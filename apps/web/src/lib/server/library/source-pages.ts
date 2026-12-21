import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { documents, documentVersions, getDb, insuranceLines, insurers, sourcePageLinks, sourcePages } from "@paluama/db";
import { approveLinks, CatalogError, checkPage, suggestedLinkIds, type LinkSelection, type PageCheckResult } from "@paluama/core/page-watch";
import { testHostsFromEnv, UrlRejectedError, validatePublicUrl } from "@paluama/core/safe-fetch";
import { writeAudit } from "../audit";
import { insurerByName } from "./catalog";
import { assertCan, LibraryError, parseOrThrow, type LibraryActor } from "./common";

/**
 * Páginas de condições gerais das seguradoras. O coordenador informa só o nome da seguradora e o endereço;
 * o sistema monta a lista de disponibilidade (ramo, produto e data de cada PDF, sem baixar) e o
 * coordenador aprova o que deve ser baixado. A lógica fica no núcleo (@paluama/core/page-watch),
 * usada também pelo worker.
 */

const pageSchema = z.object({
  name: z.string().trim().max(120, "Nome muito longo.").optional(),
  url: z.string().trim().min(10, "Informe o endereço da página.").max(2000, "Endereço muito longo."),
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
    disponiveis: number; novos: number; na_fila: number; importados: number; erros: number; aguardando: number;
  }>(sql`
    select p.id, p.name, p.url, p.active, i.name as insurer, p.last_checked_at, p.last_status, p.last_error,
      count(l.id) filter (where l.status = 'disponivel')::int as disponiveis,
      count(l.id) filter (where l.status = 'disponivel' and l.first_seen_at > p.created_at + interval '10 minutes')::int as novos,
      count(l.id) filter (where l.status = 'na_fila')::int as na_fila,
      count(l.id) filter (where l.status = 'importado')::int as importados,
      count(l.id) filter (where l.status = 'erro')::int as erros,
      count(l.id) filter (where l.status = 'importado' and v.approval_status = 'aguardando_revisao')::int as aguardando
    from source_pages p join insurers i on i.id = p.insurer_id
    left join source_page_links l on l.page_id = p.id
    left join document_versions v on v.id = l.version_id
    group by p.id, i.name order by i.name, p.name`);
  return rows.rows;
}

/** Avisos para a Biblioteca: PDFs que apareceram depois do cadastro e versões baixadas aguardando revisão. */
export async function sourcePageAlerts() {
  const [r] = (
    await getDb().execute<{ novos: number; aguardando: number }>(sql`
      select count(*) filter (where l.status = 'disponivel' and l.first_seen_at > p.created_at + interval '10 minutes')::int as novos,
        count(*) filter (where l.status = 'importado' and v.approval_status = 'aguardando_revisao')::int as aguardando
      from source_page_links l join source_pages p on p.id = l.page_id
      left join document_versions v on v.id = l.version_id`)
  ).rows;
  return { novos: r?.novos ?? 0, aguardando: r?.aguardando ?? 0 };
}

export async function getSourcePage(pageId: string) {
  const db = getDb();
  const page = await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
  if (!page) return null;
  const [insurer, lines, links, suggested] = await Promise.all([
    db.query.insurers.findFirst({ where: eq(insurers.id, page.insurerId) }),
    db.select({ id: insuranceLines.id, name: insuranceLines.name }).from(insuranceLines).where(eq(insuranceLines.active, true)).orderBy(asc(insuranceLines.name)),
    db
      .select({
        id: sourcePageLinks.id, url: sourcePageLinks.url, linkText: sourcePageLinks.linkText, status: sourcePageLinks.status,
        lineId: sourcePageLinks.lineId, lineName: insuranceLines.name, productName: sourcePageLinks.productName,
        linkDate: sourcePageLinks.linkDate, linkDateEnd: sourcePageLinks.linkDateEnd,
        error: sourcePageLinks.error, firstSeenAt: sourcePageLinks.firstSeenAt,
        versionId: sourcePageLinks.versionId, documentTitle: documents.title, approvalStatus: documentVersions.approvalStatus,
        processingStatus: documentVersions.processingStatus,
      })
      .from(sourcePageLinks)
      .leftJoin(insuranceLines, eq(insuranceLines.id, sourcePageLinks.lineId))
      .leftJoin(documents, eq(documents.id, sourcePageLinks.documentId))
      .leftJoin(documentVersions, eq(documentVersions.id, sourcePageLinks.versionId))
      .where(eq(sourcePageLinks.pageId, pageId))
      .orderBy(asc(insuranceLines.name), asc(sourcePageLinks.productName), sql`${sourcePageLinks.linkDate} desc nulls last`, asc(sourcePageLinks.url)),
    suggestedLinkIds(pageId),
  ]);
  const createdLimit = page.createdAt.getTime() + 10 * 60 * 1000;
  return {
    page,
    insurerName: insurer?.name ?? "",
    lines,
    links: links.map((l) => ({ ...l, suggested: suggested.has(l.id), isNew: l.firstSeenAt.getTime() > createdLimit })),
  };
}

function checkUrl(url: string) {
  try {
    return validatePublicUrl(url, testHostsFromEnv()).toString();
  } catch (error) {
    if (error instanceof UrlRejectedError) throw new LibraryError(error.message);
    throw error;
  }
}

/** Cadastra a página e já faz a primeira leitura: monta a lista de disponibilidade, sem baixar nenhum PDF. */
export async function createSourcePage(input: Record<string, unknown>, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(pageSchema, input);
  const url = checkUrl(data.url);
  const db = getDb();
  if (await db.query.sourcePages.findFirst({ where: eq(sourcePages.url, url) })) throw new LibraryError("Esta página já está cadastrada.");
  // A seguradora é informada pelo nome público; se ainda não existir, é cadastrada automaticamente.
  const insurer = await insurerByName(input.insurerName, actor);
  const name = data.name || pageNameFromUrl(url);
  const [page] = await db.insert(sourcePages).values({ insurerId: insurer.id, name, url, createdBy: actor.id }).returning({ id: sourcePages.id });
  await writeAudit({ action: "document.page_create", actorUserId: actor.id, targetType: "source_page", targetId: page.id, ipAddress: actor.ipAddress, details: { name, url } });
  const first = await checkPage(page.id, { notify: false });
  return { pageId: page.id, first };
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
 * O coordenador aprova a lista: os PDFs marcados vão para a fila de download. Quem aprova precisa poder
 * aprovar documentos, porque as versões cuja leitura sair apta serão aprovadas em seu nome.
 */
export async function approveSourceLinks(pageId: string, selections: LinkSelection[], actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  assertCan(actor, "documents.approve");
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

/** Tira um PDF da lista (ou devolve, se já estiver ignorado). */
export async function toggleIgnoreSourceLink(linkId: string, ignore: boolean, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  await getDb()
    .update(sourcePageLinks)
    .set({ status: ignore ? "ignorado" : "disponivel" })
    .where(and(eq(sourcePageLinks.id, linkId), eq(sourcePageLinks.status, ignore ? "disponivel" : "ignorado")));
}

export async function setSourcePageActive(pageId: string, active: boolean, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  await getDb().update(sourcePages).set({ active }).where(eq(sourcePages.id, pageId));
  await writeAudit({ action: "document.page_update", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress, details: { active } });
}
