import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { documents, documentVersions, getDb, insurers, sourcePageLinks, sourcePageRules, sourcePages } from "@paluama/db";
import { checkPage, importLink, type PageCheckResult } from "@paluama/core/page-watch";
import { testHostsFromEnv, UrlRejectedError, validatePublicUrl } from "@paluama/core/safe-fetch";
import { writeAudit } from "../audit";
import { assertCan, LibraryError, parseOrThrow, type LibraryActor } from "./common";

/**
 * Páginas de condições gerais das seguradoras acompanhadas pelo sistema.
 * A lógica de leitura/importação fica no núcleo (@paluama/core/page-watch), usada também pelo worker.
 */

const pageSchema = z.object({
  insurerId: z.uuid("Escolha a seguradora."),
  name: z.string().trim().min(3, "Dê um nome à página (ex.: Condições gerais — Residencial).").max(120, "Nome muito longo."),
  url: z.string().trim().min(10, "Informe o endereço da página.").max(2000, "Endereço muito longo."),
});

const ruleSchema = z.object({
  documentId: z.uuid("Escolha o documento."),
  linkFilter: z.string().trim().min(3, "O filtro precisa de pelo menos 3 letras (ex.: condições gerais auto).").max(120, "Filtro muito longo."),
});

const STATUS_ORDER = sql`case ${sourcePageLinks.status} when 'novo' then 0 when 'erro' then 1 when 'importado' then 2 when 'conhecido' then 3 else 4 end`;

export async function listSourcePages() {
  const rows = await getDb().execute<{
    id: string; name: string; url: string; active: boolean; insurer: string; last_checked_at: Date | null; last_status: string | null; last_error: string | null;
    rules: number; novos: number; importados: number; erros: number; aguardando: number;
  }>(sql`
    select p.id, p.name, p.url, p.active, i.name as insurer, p.last_checked_at, p.last_status, p.last_error,
      (select count(*)::int from source_page_rules r where r.page_id = p.id) as rules,
      count(l.id) filter (where l.status = 'novo')::int as novos,
      count(l.id) filter (where l.status = 'importado')::int as importados,
      count(l.id) filter (where l.status = 'erro')::int as erros,
      count(l.id) filter (where l.status = 'importado' and v.approval_status = 'aguardando_revisao')::int as aguardando
    from source_pages p join insurers i on i.id = p.insurer_id
    left join source_page_links l on l.page_id = p.id
    left join document_versions v on v.id = l.version_id
    group by p.id, i.name order by i.name, p.name`);
  return rows.rows;
}

/** Avisos para a Biblioteca: PDFs novos sem regra e versões baixadas aguardando revisão. */
export async function sourcePageAlerts() {
  const [r] = (
    await getDb().execute<{ novos: number; aguardando: number }>(sql`
      select count(*) filter (where l.status = 'novo')::int as novos,
        count(*) filter (where l.status = 'importado' and v.approval_status = 'aguardando_revisao')::int as aguardando
      from source_page_links l left join document_versions v on v.id = l.version_id`)
  ).rows;
  return { novos: r?.novos ?? 0, aguardando: r?.aguardando ?? 0 };
}

export async function getSourcePage(pageId: string) {
  const db = getDb();
  const page = await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
  if (!page) return null;
  const [insurer, rules, links, docs] = await Promise.all([
    db.query.insurers.findFirst({ where: eq(insurers.id, page.insurerId) }),
    db
      .select({ id: sourcePageRules.id, linkFilter: sourcePageRules.linkFilter, documentId: sourcePageRules.documentId, documentTitle: documents.title })
      .from(sourcePageRules)
      .innerJoin(documents, eq(documents.id, sourcePageRules.documentId))
      .where(eq(sourcePageRules.pageId, pageId))
      .orderBy(asc(documents.title)),
    db
      .select({
        id: sourcePageLinks.id, url: sourcePageLinks.url, linkText: sourcePageLinks.linkText, status: sourcePageLinks.status,
        error: sourcePageLinks.error, firstSeenAt: sourcePageLinks.firstSeenAt, lastSeenAt: sourcePageLinks.lastSeenAt,
        versionId: sourcePageLinks.versionId, documentTitle: documents.title, approvalStatus: documentVersions.approvalStatus,
      })
      .from(sourcePageLinks)
      .leftJoin(documents, eq(documents.id, sourcePageLinks.documentId))
      .leftJoin(documentVersions, eq(documentVersions.id, sourcePageLinks.versionId))
      .where(eq(sourcePageLinks.pageId, pageId))
      .orderBy(STATUS_ORDER, desc(sourcePageLinks.firstSeenAt), asc(sourcePageLinks.linkText)),
    db.select({ id: documents.id, title: documents.title }).from(documents).where(eq(documents.insurerId, page.insurerId)).orderBy(asc(documents.title)),
  ]);
  return { page, insurerName: insurer?.name ?? "", rules, links, documents: docs };
}

function checkUrl(url: string) {
  try {
    return validatePublicUrl(url, testHostsFromEnv()).toString();
  } catch (error) {
    if (error instanceof UrlRejectedError) throw new LibraryError(error.message);
    throw error;
  }
}

/** Cadastra a página e já faz a primeira leitura (guarda a lista atual de PDFs, sem baixar nenhum). */
export async function createSourcePage(input: Record<string, unknown>, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(pageSchema, input);
  const url = checkUrl(data.url);
  const db = getDb();
  if (!(await db.query.insurers.findFirst({ where: eq(insurers.id, data.insurerId) }))) throw new LibraryError("Seguradora não encontrada.");
  if (await db.query.sourcePages.findFirst({ where: eq(sourcePages.url, url) })) throw new LibraryError("Esta página já está cadastrada.");
  const [page] = await db.insert(sourcePages).values({ ...data, url, createdBy: actor.id }).returning({ id: sourcePages.id });
  await writeAudit({ action: "document.page_create", actorUserId: actor.id, targetType: "source_page", targetId: page.id, ipAddress: actor.ipAddress, details: { name: data.name, url } });
  const first = await checkPage(page.id, { notify: false });
  return { pageId: page.id, first };
}

export async function addRule(pageId: string, input: Record<string, unknown>, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(ruleSchema, input);
  const db = getDb();
  const page = await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, data.documentId) });
  if (!page) throw new LibraryError("Página não encontrada.");
  if (!doc || doc.insurerId !== page.insurerId) throw new LibraryError("O documento precisa ser da mesma seguradora da página.");
  await db
    .insert(sourcePageRules)
    .values({ pageId, documentId: data.documentId, linkFilter: data.linkFilter, createdBy: actor.id })
    .onConflictDoUpdate({ target: [sourcePageRules.pageId, sourcePageRules.documentId], set: { linkFilter: data.linkFilter } });
  await writeAudit({ action: "document.page_rule", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress, details: { documentId: data.documentId, filter: data.linkFilter } });
}

export async function removeRule(ruleId: string, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const [removed] = await getDb().delete(sourcePageRules).where(eq(sourcePageRules.id, ruleId)).returning();
  if (removed) {
    await writeAudit({ action: "document.page_rule", actorUserId: actor.id, targetType: "source_page", targetId: removed.pageId, ipAddress: actor.ipAddress, details: { removed: removed.linkFilter } });
  }
}

export async function checkSourcePageNow(pageId: string, actor: LibraryActor): Promise<PageCheckResult> {
  assertCan(actor, "documents.manage");
  if (!(await getDb().query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) }))) throw new LibraryError("Página não encontrada.");
  const result = await checkPage(pageId);
  await writeAudit({
    action: "document.page_check", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress,
    details: { status: result.status, imported: result.imported.length, unmatched: result.unmatched.length },
  });
  return result;
}

/** O gestor importa um PDF da página como nova versão (ex.: versões anteriores para o sinistro). */
export async function importSourceLink(linkId: string, documentId: string, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const db = getDb();
  const link = await db.query.sourcePageLinks.findFirst({ where: eq(sourcePageLinks.id, linkId) });
  const page = link ? await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, link.pageId) }) : null;
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, documentId) });
  if (!link || !page) throw new LibraryError("PDF não encontrado.");
  if (!doc || doc.insurerId !== page.insurerId) throw new LibraryError("O documento precisa ser da mesma seguradora da página.");
  try {
    const created = await importLink(linkId, documentId, actor.id);
    await writeAudit({ action: "document.page_import", actorUserId: actor.id, targetType: "document_version", targetId: created.versionId, ipAddress: actor.ipAddress, details: { url: link.url, duplicate: created.duplicate } });
    return created;
  } catch (error) {
    if (error instanceof UrlRejectedError) throw new LibraryError(error.message);
    throw error;
  }
}

export async function ignoreSourceLink(linkId: string, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  await getDb().update(sourcePageLinks).set({ status: "ignorado" }).where(and(eq(sourcePageLinks.id, linkId), eq(sourcePageLinks.status, "novo")));
}

export async function setSourcePageActive(pageId: string, active: boolean, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  await getDb().update(sourcePages).set({ active }).where(eq(sourcePages.id, pageId));
  await writeAudit({ action: "document.page_update", actorUserId: actor.id, targetType: "source_page", targetId: pageId, ipAddress: actor.ipAddress, details: { active } });
}
