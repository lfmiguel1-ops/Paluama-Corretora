import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { documents, documentVersions, getDb, insuranceLines, insurers, sourcePageLinks, sourcePages } from "@paluama/db";
import { siteDomain } from "@paluama/core/catalog-classify";
import { approveLinks, CatalogError, checkPage, queueAvailableLinks, type LinkSelection, type PageCheckResult } from "@paluama/core/page-watch";
import { testHostsFromEnv, UrlRejectedError, validatePublicUrl } from "@paluama/core/safe-fetch";
import { writeAudit } from "../audit";
import { comparableName, insurerByName } from "./catalog";
import { assertCan, LibraryError, parseOrThrow, type LibraryActor } from "./common";

/**
 * Fontes: páginas de condições gerais das seguradoras. O coordenador informa só o nome da seguradora e o
 * endereço; o sistema identifica o ramo, baixa os PDFs com até 5 anos e eles passam a valer na consulta
 * depois de lidos (sem aprovação manual). A lógica fica no núcleo (@paluama/core/page-watch), usada
 * também pelo worker.
 *
 * TRAVA DE ORIGEM: o site de uma seguradora (insurers.domains) não pode ser fonte de outra.
 */

const pageSchema = z.object({
  name: z.string().trim().max(120, "Nome muito longo.").optional(),
  url: z.string().trim().min(10, "Informe o endereço da página.").max(2000, "Endereço muito longo."),
  lineId: z.union([z.uuid(), z.literal("")]).optional(),
});

/** Nome da página tirado do endereço (ex.: .../condicoes-gerais/seguro-residencial → "Seguro residencial"). */
export function pageNameFromUrl(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "";
    const words = decodeURIComponent(last).replace(/\.[a-z]{2,5}$/i, "").replace(/[-_]+/g, " ").trim();
    if (words.length >= 3) return (words[0].toUpperCase() + words.slice(1).toLowerCase()).slice(0, 120);
    return new URL(url).hostname;
  } catch {
    return "Condições gerais";
  }
}

export async function listSourcePages() {
  const rows = await getDb().execute<{
    id: string; name: string; url: string; active: boolean; insurer: string; last_checked_at: Date | null; last_status: string | null; last_error: string | null;
    disponiveis: number; novos: number; na_fila: number; importados: number; erros: number; aguardando: number; line: string | null;
  }>(sql`
    select p.id, p.name, p.url, p.active, i.name as insurer, ln.name as line, p.last_checked_at, p.last_status, p.last_error,
      count(l.id) filter (where l.status = 'disponivel')::int as disponiveis,
      count(l.id) filter (where l.status = 'disponivel' and l.first_seen_at > p.created_at + interval '10 minutes')::int as novos,
      count(l.id) filter (where l.status = 'na_fila')::int as na_fila,
      count(l.id) filter (where l.status = 'importado')::int as importados,
      count(l.id) filter (where l.status = 'erro')::int as erros,
      count(l.id) filter (where l.status = 'importado' and v.approval_status = 'aguardando_revisao' and v.processing_status <> 'processado')::int as aguardando
    from source_pages p join insurers i on i.id = p.insurer_id
    left join insurance_lines ln on ln.id = p.line_id
    left join source_page_links l on l.page_id = p.id
    left join document_versions v on v.id = l.version_id
    group by p.id, i.name, ln.name order by i.name, p.name`);
  return rows.rows;
}

/** Avisos para a Biblioteca: fontes cujo ramo não foi identificado (nada é baixado até escolher). */
export async function sourcePageAlerts() {
  const [r] = (
    await getDb().execute<{ sem_ramo: number }>(sql`select count(*)::int as sem_ramo from source_pages where active and line_id is null and last_status = 'ok'`)
  ).rows;
  return { semRamo: r?.sem_ramo ?? 0 };
}

export async function getSourcePage(pageId: string) {
  const db = getDb();
  const page = await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
  if (!page) return null;
  const [insurer, lines, links] = await Promise.all([
    db.query.insurers.findFirst({ where: eq(insurers.id, page.insurerId) }),
    db.select({ id: insuranceLines.id, name: insuranceLines.name }).from(insuranceLines).where(eq(insuranceLines.active, true)).orderBy(asc(insuranceLines.name)),
    db
      .select({
        id: sourcePageLinks.id, url: sourcePageLinks.url, linkText: sourcePageLinks.linkText, status: sourcePageLinks.status,
        lineId: sourcePageLinks.lineId, lineName: insuranceLines.name, productName: sourcePageLinks.productName,
        linkDate: sourcePageLinks.linkDate, linkDateEnd: sourcePageLinks.linkDateEnd,
        error: sourcePageLinks.error, firstSeenAt: sourcePageLinks.firstSeenAt,
        versionId: sourcePageLinks.versionId, documentTitle: documents.title, approvalStatus: documentVersions.approvalStatus,
        processingStatus: documentVersions.processingStatus, validityStatus: documentVersions.validityStatus, qualityStatus: documentVersions.qualityStatus,
      })
      .from(sourcePageLinks)
      .leftJoin(insuranceLines, eq(insuranceLines.id, sourcePageLinks.lineId))
      .leftJoin(documents, eq(documents.id, sourcePageLinks.documentId))
      .leftJoin(documentVersions, eq(documentVersions.id, sourcePageLinks.versionId))
      .where(eq(sourcePageLinks.pageId, pageId))
      .orderBy(asc(insuranceLines.name), asc(sourcePageLinks.productName), sql`${sourcePageLinks.linkDate} desc nulls last`, asc(sourcePageLinks.url)),
  ]);
  return { page, insurerName: insurer?.name ?? "", lines, links };
}

function checkUrl(url: string) {
  try {
    return validatePublicUrl(url, testHostsFromEnv()).toString();
  } catch (error) {
    if (error instanceof UrlRejectedError) throw new LibraryError(error.message);
    throw error;
  }
}

/**
 * Trava de origem: o site do endereço não pode estar ligado a OUTRA seguradora. Devolve o site, que é
 * gravado na seguradora (uma seguradora pode ter mais de um site).
 */
async function assertSiteBelongsTo(url: string, insurerName: string): Promise<string> {
  const site = siteDomain(url);
  if (!site) throw new LibraryError("Endereço inválido.");
  const owners = await getDb()
    .select({ id: insurers.id, name: insurers.name })
    .from(insurers)
    .where(sql`${site} = any(${insurers.domains})`);
  const other = owners.find((o) => comparableName(o.name) !== comparableName(insurerName));
  if (other) {
    throw new LibraryError(`O site ${site} já está ligado à seguradora "${other.name}". Uma fonte não pode misturar seguradoras: confira o nome ou o endereço.`);
  }
  return site;
}

/**
 * Cadastra a fonte e já faz a primeira leitura: identifica o ramo e coloca na fila os PDFs com até 5 anos.
 * Se o ramo não for identificado, nada é baixado até o coordenador escolher (setSourcePageLine).
 */
export async function createSourcePage(input: Record<string, unknown>, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(pageSchema, input);
  const url = checkUrl(data.url);
  const db = getDb();
  if (await db.query.sourcePages.findFirst({ where: eq(sourcePages.url, url) })) throw new LibraryError("Esta página já está cadastrada.");
  const rawName = typeof input.insurerName === "string" ? input.insurerName : "";
  if (rawName.trim().length < 2) throw new LibraryError("Informe o nome da seguradora.");
  const site = await assertSiteBelongsTo(url, rawName.replace(/\s+/g, " ").trim());
  // A seguradora é informada pelo nome público; se ainda não existir, é cadastrada automaticamente.
  const insurer = await insurerByName(input.insurerName, actor);
  await db
    .update(insurers)
    .set({ domains: sql`array(select distinct unnest(${insurers.domains} || array[${site}]::text[]))` })
    .where(eq(insurers.id, insurer.id));
  const lineId = data.lineId || null;
  if (lineId && !(await db.query.insuranceLines.findFirst({ where: eq(insuranceLines.id, lineId) }))) throw new LibraryError("Ramo inválido.");
  const name = data.name || pageNameFromUrl(url);
  const [page] = await db.insert(sourcePages).values({ insurerId: insurer.id, name, url, lineId, createdBy: actor.id }).returning({ id: sourcePages.id });
  await writeAudit({ action: "document.page_create", actorUserId: actor.id, targetType: "source_page", targetId: page.id, ipAddress: actor.ipAddress, details: { name, url, site } });
  const first = await checkPage(page.id, { notify: false });
  return { pageId: page.id, first };
}

/** O coordenador escolhe (ou troca) o ramo da fonte; os PDFs ainda não baixados entram na fila. */
export async function setSourcePageLine(pageId: string, lineId: string, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const db = getDb();
  if (!(await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) }))) throw new LibraryError("Página não encontrada.");
  if (!(await db.query.insuranceLines.findFirst({ where: eq(insuranceLines.id, lineId) }))) throw new LibraryError("Escolha o ramo.");
  await db.update(sourcePages).set({ lineId }).where(eq(sourcePages.id, pageId));
  await writeAudit({ action: "document.page_update", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress, details: { lineId } });
  // Os PDFs já listados vão para a fila na hora; depois a página é relida (PDFs novos).
  const queued = await queueAvailableLinks(pageId);
  const check = await checkPage(pageId, { notify: false });
  return { queued: queued + check.queued, check };
}

export async function checkSourcePageNow(pageId: string, actor: LibraryActor): Promise<PageCheckResult> {
  assertCan(actor, "documents.manage");
  if (!(await getDb().query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) }))) throw new LibraryError("Página não encontrada.");
  const result = await checkPage(pageId);
  await writeAudit({
    action: "document.page_check", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress,
    details: { status: result.status, available: result.available.length, changed: result.changed.length },
  });
  return result;
}

/**
 * Recoloca na fila PDFs que deram erro ou que foram tirados da lista ("Baixar de novo").
 */
export async function approveSourceLinks(pageId: string, selections: LinkSelection[], actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  try {
    const r = await approveLinks(pageId, selections, actor.id);
    await writeAudit({
      action: "document.page_approve_list", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress,
      details: { queued: r.queued },
    });
    return r;
  } catch (error) {
    if (error instanceof CatalogError) throw new LibraryError(error.message);
    throw error;
  }
}

export async function setSourcePageActive(pageId: string, active: boolean, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  await getDb().update(sourcePages).set({ active }).where(eq(sourcePages.id, pageId));
  await writeAudit({ action: "document.page_update", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress, details: { active } });
}
