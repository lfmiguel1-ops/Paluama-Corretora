/**
 * Acompanhamento das páginas de condições gerais das seguradoras.
 *
 * O coordenador cadastra só a seguradora e o endereço da página. O sistema:
 *  1. lê a página (só o HTML, sem baixar PDFs) e classifica cada PDF por ramo, produto e data
 *     (catalog-classify.ts) — a "lista de disponibilidade";
 *  2. PDFs com mais de 5 anos ficam como "antigo" e NUNCA são baixados;
 *  3. o coordenador confere a lista e aprova; só então os PDFs aprovados são baixados (fila do worker),
 *     guardados em seguradora › ramo › produto e processados;
 *  4. se a leitura do PDF sair "apta" (sem ressalvas), a versão é aprovada em nome de quem aprovou a lista;
 *     senão fica aguardando revisão (finalizePreApproval);
 *  5. toda semana a página é relida: PDFs novos entram na lista e a equipe recebe um e-mail;
 *     PDFs já baixados são conferidos com "mudou?" (ETag/Last-Modified ou código do arquivo).
 */
import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  auditLogs,
  documentApprovals,
  documentProducts,
  documents,
  documentVersions,
  getDb,
  insuranceLines,
  insuranceProducts,
  insurers,
  sourcePageLinks,
  sourcePages,
  users,
  type SourceLinkStatus,
} from "@paluama/db";
import { classifyLine, currentLinkIds, isTooOld, linkDates, productNameFor, type LineForClassification } from "./catalog-classify";
import { escapeHtml, sendCoreMail } from "./mailer";
import { enqueueLinkDownloads, enqueueProcessing } from "./queue";
import { extractPdfLinks, filenameFromUrl, looksLikePdf, maxDownloadBytes, safeFetch, testHostsFromEnv, UrlRejectedError } from "./safe-fetch";
import { saveOriginal, sha256 } from "./storage";

const PAGE_MAX_BYTES = 10 * 1024 * 1024;

function decodedName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
}

/** Nome da versão: o texto do link (ex.: "Condições Gerais Auto - 10/2026") ou, se for genérico, o nome do arquivo. */
export function versionLabelFor(linkText: string, url: string): string {
  const text = linkText.replace(/\s+\d+(?:[.,]\d+)?\s*(?:KB|MB)\s*$/i, "").replace(/\s+/g, " ").trim();
  const generic = !text || text.length < 4 || /^(download|baixar|clique aqui|acesse|pdf|ver|abrir)$/i.test(text);
  const label = generic ? decodedName(url).replace(/\.pdf$/i, "").replace(/[_]+/g, " ") : text;
  return (label || "Versão importada").slice(0, 60);
}

export interface NewVersionInput {
  documentId: string;
  versionLabel: string;
  bytes: Uint8Array;
  url: string;
  finalUrl: string;
  uploadedBy: string | null;
  /** Vigência lida no nome do arquivo (só sugestão; confirmada na aprovação). */
  validFrom?: string | null;
  validUntil?: string | null;
  /** Quem aprovou o download na lista (aprovação automática se a leitura sair apta). */
  preApprovedBy?: string | null;
}

/**
 * Cria a versão a partir do PDF baixado e envia para processamento.
 * Se o mesmo arquivo (mesmo conteúdo) já existir, não duplica: devolve a versão existente.
 */
export async function createVersionFromBytes(input: NewVersionInput): Promise<{ versionId: string; duplicate: boolean }> {
  const hash = sha256(input.bytes);
  const db = getDb();
  const existing = await db.query.documentVersions.findFirst({ where: eq(documentVersions.sha256, hash) });
  if (existing) return { versionId: existing.id, duplicate: true };
  const storageKey = await saveOriginal(input.bytes, hash);
  const [v] = await db
    .insert(documentVersions)
    .values({
      documentId: input.documentId,
      versionLabel: input.versionLabel,
      sourceType: "url",
      sourceUrl: input.url,
      sourceFinalUrl: input.finalUrl,
      sourceCapturedAt: new Date(),
      originalFilename: filenameFromUrl(input.finalUrl).slice(0, 300),
      sha256: hash,
      fileSize: input.bytes.length,
      storageKey,
      uploadedBy: input.uploadedBy,
      validFrom: input.validFrom ?? null,
      validUntil: input.validUntil ?? null,
      preApprovedBy: input.preApprovedBy ?? null,
      preApprovedAt: input.preApprovedBy ? new Date() : null,
    })
    .returning({ id: documentVersions.id });
  await enqueueProcessing(v.id);
  return { versionId: v.id, duplicate: false };
}

async function downloadPdf(url: string, conditional?: { etag: string | null; lastModified: string | null }) {
  const result = await safeFetch(url, {
    maxBytes: maxDownloadBytes(),
    timeoutMs: 120_000,
    testAllowedHosts: testHostsFromEnv(),
    ifNoneMatch: conditional?.etag,
    ifModifiedSince: conditional?.lastModified,
  });
  if (!result.notModified && !looksLikePdf(result.bytes)) throw new UrlRejectedError("O endereço não leva a um PDF.");
  return result;
}

const errorText = (error: unknown) =>
  error instanceof UrlRejectedError ? error.message : `Falha ao baixar: ${String((error as Error)?.message ?? error).slice(0, 200)}`;

export interface PageCheckResult {
  status: "ok" | "erro";
  error?: string;
  /** Primeira leitura: monta a lista de disponibilidade sem avisar ninguém (o coordenador está olhando). */
  baseline: boolean;
  totalLinks: number;
  /** PDFs que apareceram nesta leitura e aguardam a aprovação do coordenador na lista. */
  available: Array<{ text: string; url: string; line: string | null; product: string | null; date: string | null }>;
  /** PDFs novos com mais de 5 anos (só listados). */
  old: number;
  /** PDFs já baixados que mudaram no mesmo endereço (nova versão aguardando revisão). */
  changed: Array<{ text: string; url: string; versionId: string; documentTitle: string }>;
  failures: Array<{ text: string; url: string; error: string }>;
}

async function classificationContext(insurerId: string) {
  const db = getDb();
  const insurer = await db.query.insurers.findFirst({ where: eq(insurers.id, insurerId) });
  const lines: LineForClassification[] = await db
    .select({ id: insuranceLines.id, name: insuranceLines.name, keywords: insuranceLines.keywords })
    .from(insuranceLines)
    .where(eq(insuranceLines.active, true));
  return { insurerName: insurer?.name ?? "", lines };
}

function classify(text: string, url: string, ctx: Awaited<ReturnType<typeof classificationContext>>) {
  const dates = linkDates(text, url);
  return {
    lineId: classifyLine(text, url, ctx.lines),
    productName: productNameFor(url, ctx.insurerName, ctx.lines),
    linkDate: dates.from,
    linkDateEnd: dates.until,
  };
}

const LISTED: SourceLinkStatus[] = ["disponivel", "antigo", "conhecido", "novo"];

/**
 * Completa o ramo (e o produto) dos PDFs ainda na lista que ficaram sem ramo, sem ler a página de novo.
 * Usado quando um ramo é cadastrado ou ganha palavras-chave. Não mexe no que o coordenador já escolheu.
 */
export async function reclassifyListedLinks(): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ id: sourcePageLinks.id, linkText: sourcePageLinks.linkText, url: sourcePageLinks.url, productName: sourcePageLinks.productName, insurerId: sourcePages.insurerId })
    .from(sourcePageLinks)
    .innerJoin(sourcePages, eq(sourcePages.id, sourcePageLinks.pageId))
    .where(and(inArray(sourcePageLinks.status, [...LISTED, "ignorado"]), isNull(sourcePageLinks.lineId)));
  const contexts = new Map<string, Awaited<ReturnType<typeof classificationContext>>>();
  let updated = 0;
  for (const row of rows) {
    let ctx = contexts.get(row.insurerId);
    if (!ctx) contexts.set(row.insurerId, (ctx = await classificationContext(row.insurerId)));
    const c = classify(row.linkText, row.url, ctx);
    if (!c.lineId) continue;
    // O produto lido sem o ramo cadastrado pode ter ficado com a palavra do ramo (ex.: "Resid Essencial"):
    // recalcula. Na lista, o produto ainda não foi confirmado pelo coordenador (isso só acontece ao aprovar).
    await db.update(sourcePageLinks).set({ lineId: c.lineId, productName: c.productName ?? row.productName }).where(eq(sourcePageLinks.id, row.id));
    updated++;
  }
  return updated;
}

/** Lê a página, atualiza a lista de disponibilidade e confere os PDFs já baixados. Nunca baixa PDF novo. */
export async function checkPage(pageId: string, opts: { notify?: boolean } = {}): Promise<PageCheckResult> {
  const db = getDb();
  const page = await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
  if (!page) throw new Error("Página não encontrada.");
  // Primeira leitura BEM-SUCEDIDA = referência. Se a primeira tentativa falhou (site fora do ar),
  // a próxima ainda é a referência e não dispara e-mail de "PDFs novos".
  const [{ n: knownCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId));
  const baseline = knownCount === 0;
  const result: PageCheckResult = { status: "ok", baseline, totalLinks: 0, available: [], old: 0, changed: [], failures: [] };

  let links: Array<{ url: string; text: string }>;
  try {
    const html = await safeFetch(page.url, { maxBytes: PAGE_MAX_BYTES, timeoutMs: 60_000, testAllowedHosts: testHostsFromEnv() });
    if (!html.contentType.includes("html")) throw new UrlRejectedError("O endereço não é uma página (HTML).");
    links = extractPdfLinks(Buffer.from(html.bytes).toString("utf8"), html.finalUrl);
    if (links.length === 0) throw new UrlRejectedError("Nenhum PDF encontrado na página. O site pode ter mudado de formato.");
  } catch (error) {
    const message = errorText(error);
    await db.update(sourcePages).set({ lastCheckedAt: new Date(), lastStatus: "erro", lastError: message }).where(eq(sourcePages.id, pageId));
    return { ...result, status: "erro", error: message };
  }
  result.totalLinks = links.length;

  const ctx = await classificationContext(page.insurerId);
  const lineName = new Map(ctx.lines.map((l) => [l.id, l.name]));
  const known = new Map((await db.select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId))).map((l) => [l.url, l]));
  const now = new Date();
  const seen: string[] = [];
  for (const link of links) {
    const existing = known.get(link.url);
    if (existing) {
      seen.push(existing.id);
      continue;
    }
    const c = classify(link.text, link.url, ctx);
    const status: SourceLinkStatus = isTooOld(c.linkDate, now) ? "antigo" : "disponivel";
    const [row] = await db
      .insert(sourcePageLinks)
      .values({ pageId, url: link.url, linkText: link.text.slice(0, 300), status, ...c, firstSeenAt: now, lastSeenAt: now })
      .onConflictDoNothing()
      .returning({ id: sourcePageLinks.id });
    if (!row || baseline) continue;
    if (status === "antigo") result.old += 1;
    else result.available.push({ text: link.text, url: link.url, line: c.lineId ? (lineName.get(c.lineId) ?? null) : null, product: c.productName, date: c.linkDate });
  }
  if (seen.length) await db.update(sourcePageLinks).set({ lastSeenAt: now }).where(inArray(sourcePageLinks.id, seen));

  // PDFs ainda na lista: completa a classificação (ex.: ramo cadastrado ou palavra-chave nova depois da
  // primeira leitura) sem desfazer o que o coordenador já corrigiu, e aplica o limite de 5 anos.
  for (const row of known.values()) {
    if (!LISTED.includes(row.status)) continue;
    const c = classify(row.linkText, row.url, ctx);
    const date = row.linkDate ?? c.linkDate;
    await db
      .update(sourcePageLinks)
      .set({
        status: isTooOld(date, now) ? "antigo" : "disponivel",
        lineId: row.lineId ?? c.lineId,
        productName: row.productName ?? c.productName,
        linkDate: date,
        linkDateEnd: row.linkDateEnd ?? c.linkDateEnd,
      })
      .where(eq(sourcePageLinks.id, row.id));
  }

  // PDFs já baixados: o arquivo no mesmo endereço mudou? Pergunta sem baixar quando o site informa
  // ETag/Last-Modified; quando não informa, baixa e compara o código de integridade (sha256).
  // A versão nova fica aguardando revisão (não é aprovada sozinha: ninguém aprovou este arquivo).
  const imported = await db
    .select()
    .from(sourcePageLinks)
    .where(and(eq(sourcePageLinks.pageId, pageId), eq(sourcePageLinks.status, "importado")));
  for (const link of imported) {
    if (!link.documentId) continue;
    try {
      const file = await downloadPdf(link.url, { etag: link.etag, lastModified: link.lastModified });
      if (file.notModified) {
        await db.update(sourcePageLinks).set({ checkedAt: now }).where(eq(sourcePageLinks.id, link.id));
        continue;
      }
      const hash = sha256(file.bytes);
      if (hash !== link.sha256) {
        const created = await createVersionFromBytes({
          documentId: link.documentId,
          versionLabel: versionLabelFor(`${link.linkText} (atualizado ${now.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })})`, link.url),
          bytes: file.bytes,
          url: link.url,
          finalUrl: file.finalUrl,
          uploadedBy: page.createdBy,
        });
        if (!created.duplicate) {
          const doc = await db.query.documents.findFirst({ where: eq(documents.id, link.documentId) });
          result.changed.push({ text: link.linkText || link.url, url: link.url, versionId: created.versionId, documentTitle: doc?.title ?? "" });
        }
        await db.update(sourcePageLinks).set({ versionId: created.versionId, sha256: hash }).where(eq(sourcePageLinks.id, link.id));
      }
      await db.update(sourcePageLinks).set({ etag: file.etag, lastModified: file.lastModified, checkedAt: now, error: null }).where(eq(sourcePageLinks.id, link.id));
    } catch (error) {
      const message = errorText(error);
      result.failures.push({ text: link.linkText, url: link.url, error: message });
      await db.update(sourcePageLinks).set({ error: message, checkedAt: now }).where(eq(sourcePageLinks.id, link.id));
    }
  }

  await db.update(sourcePages).set({ lastCheckedAt: now, lastStatus: "ok", lastError: null }).where(eq(sourcePages.id, pageId));
  await db.insert(auditLogs).values({
    action: "document.page_check",
    targetType: "source_page",
    targetId: pageId,
    details: { baseline, links: links.length, available: result.available.length, old: result.old, changed: result.changed.length, failures: result.failures.length },
  });
  if (opts.notify !== false && (result.available.length || result.changed.length || result.failures.length)) {
    await notifyTeam(page, result).catch((error) => console.error("[páginas] aviso por e-mail falhou", error));
  }
  return result;
}

const fmtDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "sem data");

async function notifyTeam(page: typeof sourcePages.$inferSelect, r: PageCheckResult) {
  const db = getDb();
  const insurer = await db.query.insurers.findFirst({ where: eq(insurers.id, page.insurerId) });
  const team = await db
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.status, "ativo"), inArray(users.role, ["administrador", "gestor_documental"])));
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const lines: string[] = [];
  if (r.available.length) {
    lines.push("Novos PDFs na página, aguardando sua aprovação na lista de disponibilidade (nada foi baixado):");
    for (const a of r.available.slice(0, 40)) {
      lines.push(`- ${a.line ?? "Ramo a classificar"} › ${a.product ?? "produto a definir"} (${fmtDate(a.date)}): ${a.text || a.url}`);
    }
  }
  if (r.changed.length) {
    lines.push("", "Arquivos alterados no mesmo endereço (nova versão aguardando revisão, ainda NÃO está nas respostas):");
    for (const c of r.changed) lines.push(`- ${c.documentTitle}: ${c.text}`);
  }
  if (r.failures.length) {
    lines.push("", "Falhas ao conferir:");
    for (const f of r.failures.slice(0, 10)) lines.push(`- ${f.text || f.url}: ${f.error}`);
  }
  const link = base ? `${base}/biblioteca/fontes/${page.id}` : "";
  const text = `${lines.join("\n")}\n\nRevise em: ${link || "Biblioteca › Páginas das seguradoras"}`;
  const html =
    lines.map((l) => (l ? `<p style="margin:0 0 6px">${escapeHtml(l)}</p>` : "<br>")).join("") +
    (link ? `<p><a href="${escapeHtml(link)}">Abrir na Central de Inteligência</a></p>` : "");
  for (const member of team) {
    await sendCoreMail({ to: member.email, subject: `Atualizações nas condições gerais — ${insurer?.name ?? page.name}`, text, html });
  }
}

/** Todas as páginas ativas (rodado pelo worker toda semana). */
export async function checkAllPages(): Promise<{ pages: number; available: number; changed: number; errors: number }> {
  const pages = await getDb().select({ id: sourcePages.id }).from(sourcePages).where(eq(sourcePages.active, true)).orderBy(desc(sourcePages.createdAt));
  let available = 0;
  let changed = 0;
  let errors = 0;
  for (const p of pages) {
    try {
      const r = await checkPage(p.id);
      available += r.available.length;
      changed += r.changed.length;
      if (r.status === "erro") errors += 1;
    } catch (error) {
      errors += 1;
      console.error("[páginas] falha ao verificar", p.id, error);
    }
  }
  return { pages: pages.length, available, changed, errors };
}

// ---------------------------------------------------------------------------
// Aprovação da lista e download
// ---------------------------------------------------------------------------

export class CatalogError extends Error {}

export interface LinkSelection {
  linkId: string;
  lineId: string;
  /** Vazio = produto com o nome do ramo (ex.: "Residencial"). */
  productName?: string | null;
}

/** Ids dos PDFs pré-marcados na lista: a versão mais recente de cada ramo + produto (com data, até 5 anos). */
export async function suggestedLinkIds(pageId: string): Promise<Set<string>> {
  const rows = await getDb()
    .select({ id: sourcePageLinks.id, lineId: sourcePageLinks.lineId, productName: sourcePageLinks.productName, linkDate: sourcePageLinks.linkDate, status: sourcePageLinks.status })
    .from(sourcePageLinks)
    .where(eq(sourcePageLinks.pageId, pageId));
  // Considera também os já baixados: se a versão mais recente já está na biblioteca, nada é pré-marcado.
  const current = currentLinkIds(rows.filter((r) => r.status !== "antigo" && r.status !== "ignorado"));
  return new Set(rows.filter((r) => current.has(r.id) && r.status === "disponivel").map((r) => r.id));
}

/**
 * O coordenador aprova a lista: os PDFs escolhidos vão para a fila de download. Regras:
 * só PDFs desta página, ainda não baixados, com ramo; NUNCA PDFs com mais de 5 anos.
 */
export async function approveLinks(pageId: string, selections: LinkSelection[], actorId: string): Promise<{ queued: number }> {
  if (!selections.length) throw new CatalogError("Marque pelo menos um PDF.");
  const db = getDb();
  const ids = selections.map((s) => s.linkId);
  const rows = new Map((await db.select().from(sourcePageLinks).where(and(eq(sourcePageLinks.pageId, pageId), inArray(sourcePageLinks.id, ids)))).map((r) => [r.id, r]));
  const lineIds = new Set((await db.select({ id: insuranceLines.id }).from(insuranceLines)).map((l) => l.id));
  for (const s of selections) {
    const row = rows.get(s.linkId);
    if (!row) throw new CatalogError("Um dos PDFs não pertence a esta página.");
    if (row.status === "antigo" || isTooOld(row.linkDate)) throw new CatalogError(`"${row.linkText || row.url}" tem mais de 5 anos e não pode ser baixado.`);
    if (!["disponivel", "erro", "ignorado"].includes(row.status)) throw new CatalogError(`"${row.linkText || row.url}" já foi baixado ou está na fila.`);
    if (!s.lineId || !lineIds.has(s.lineId)) throw new CatalogError(`Escolha o ramo de "${row.linkText || row.url}".`);
  }
  await db.transaction(async (tx) => {
    for (const s of selections) {
      const product = (s.productName ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null;
      await tx
        .update(sourcePageLinks)
        .set({ status: "na_fila", lineId: s.lineId, productName: product, approvedBy: actorId, error: null })
        .where(eq(sourcePageLinks.id, s.linkId));
    }
  });
  await enqueueLinkDownloads();
  return { queued: selections.length };
}

/** Produto (seguradora + ramo + nome) e o documento "Condições gerais" dele; cria se ainda não existirem. */
export async function documentFor(insurerId: string, lineId: string, productName: string, createdBy: string | null) {
  const db = getDb();
  const findProduct = () =>
    db.query.insuranceProducts.findFirst({
      where: and(eq(insuranceProducts.insurerId, insurerId), eq(insuranceProducts.lineId, lineId), sql`lower(${insuranceProducts.name}) = lower(${productName})`),
    });
  let product = await findProduct();
  if (!product) {
    await db.insert(insuranceProducts).values({ insurerId, lineId, name: productName }).onConflictDoNothing();
    product = await findProduct();
  }
  if (!product) throw new Error("Não foi possível cadastrar o produto.");
  const [existing] = await db
    .select({ id: documents.id, title: documents.title })
    .from(documents)
    .innerJoin(documentProducts, eq(documentProducts.documentId, documents.id))
    .where(and(eq(documentProducts.productId, product.id), eq(documents.documentType, "condicoes_gerais")))
    .limit(1);
  if (existing) return existing;
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(documents)
      .values({ insurerId, lineId, documentType: "condicoes_gerais", title: `Condições gerais — ${product.name}`, createdBy })
      .returning({ id: documents.id, title: documents.title });
    await tx.insert(documentProducts).values({ documentId: doc.id, productId: product.id });
    return doc;
  });
}

/** Baixa os PDFs aprovados na lista (rodado pelo worker). Cada um vira uma versão do produto certo. */
export async function downloadQueuedLinks(): Promise<{ downloaded: number; duplicates: number; failures: number }> {
  const db = getDb();
  const queued = await db
    .select({ link: sourcePageLinks, insurerId: sourcePages.insurerId, lineName: insuranceLines.name })
    .from(sourcePageLinks)
    .innerJoin(sourcePages, eq(sourcePages.id, sourcePageLinks.pageId))
    .leftJoin(insuranceLines, eq(insuranceLines.id, sourcePageLinks.lineId))
    .where(eq(sourcePageLinks.status, "na_fila"))
    .orderBy(sourcePageLinks.linkDate);
  const totals = { downloaded: 0, duplicates: 0, failures: 0 };
  for (const { link, insurerId, lineName } of queued) {
    try {
      // Conferência final (a regra vale mesmo se alguém mexer no banco): nada com mais de 5 anos.
      if (isTooOld(link.linkDate)) throw new UrlRejectedError("PDF com mais de 5 anos: não é baixado.");
      if (!link.lineId || !lineName) throw new UrlRejectedError("Ramo não definido.");
      const doc = await documentFor(insurerId, link.lineId, link.productName || lineName, link.approvedBy);
      const file = await downloadPdf(link.url);
      const created = await createVersionFromBytes({
        documentId: doc.id,
        versionLabel: versionLabelFor(link.linkText, link.url),
        bytes: file.bytes,
        url: link.url,
        finalUrl: file.finalUrl,
        uploadedBy: link.approvedBy,
        validFrom: link.linkDate,
        validUntil: link.linkDateEnd,
        preApprovedBy: link.approvedBy,
      });
      if (created.duplicate) totals.duplicates += 1;
      else totals.downloaded += 1;
      await db
        .update(sourcePageLinks)
        .set({ status: "importado", documentId: doc.id, versionId: created.versionId, etag: file.etag, lastModified: file.lastModified, sha256: sha256(file.bytes), error: null, checkedAt: new Date() })
        .where(eq(sourcePageLinks.id, link.id));
      await db.insert(auditLogs).values({
        action: "document.page_import",
        actorUserId: link.approvedBy,
        targetType: "document_version",
        targetId: created.versionId,
        details: { url: link.url, duplicate: created.duplicate },
      });
    } catch (error) {
      totals.failures += 1;
      await db.update(sourcePageLinks).set({ status: "erro", error: errorText(error), checkedAt: new Date() }).where(eq(sourcePageLinks.id, link.id));
    }
  }
  return totals;
}

// ---------------------------------------------------------------------------
// Aprovação automática
// ---------------------------------------------------------------------------

function dayBefore(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export type PreApprovalOutcome = "aprovada" | "revisao" | "nada";

/**
 * Depois do processamento: a versão baixada pela lista é aprovada em nome de quem aprovou a lista, mas
 * SÓ se a leitura saiu "apta" (sem ressalvas) e a pessoa ainda pode aprovar. Senão, fica para revisão.
 * Vigência: a mais recente do documento fica vigente e encerra a anterior (dia anterior ao início);
 * uma versão mais antiga escolhida manualmente entra como histórico.
 */
export async function finalizePreApproval(versionId: string): Promise<PreApprovalOutcome> {
  const db = getDb();
  const version = await db.query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
  if (!version?.preApprovedBy || version.approvalStatus !== "aguardando_revisao" || version.processingStatus !== "processado") return "nada";
  const approver = await db.query.users.findFirst({ where: eq(users.id, version.preApprovedBy) });
  const canApprove = approver?.status === "ativo" && (approver.role === "administrador" || approver.role === "gestor_documental");
  const others = await db
    .select({ id: documentVersions.id, validFrom: documentVersions.validFrom, validityStatus: documentVersions.validityStatus })
    .from(documentVersions)
    .where(and(eq(documentVersions.documentId, version.documentId), ne(documentVersions.id, versionId), eq(documentVersions.approvalStatus, "aprovado")));

  let reason: string | null = null;
  if (!canApprove) reason = "quem aprovou a lista não tem mais permissão para aprovar";
  else if (version.qualityStatus !== "apto") reason = "a leitura do PDF teve ressalvas";
  else if (!version.validFrom && others.length) reason = "o PDF não tem data e o produto já tem outra versão aprovada";
  if (reason) {
    await db
      .update(documentVersions)
      .set({ notes: [version.notes, `Download aprovado na lista, mas ${reason}: confira antes de aprovar.`].filter(Boolean).join("\n") })
      .where(eq(documentVersions.id, versionId));
    return "revisao";
  }

  const from = version.validFrom;
  const newer = from ? others.filter((o) => o.validFrom && o.validFrom > from).sort((a, b) => a.validFrom!.localeCompare(b.validFrom!)) : [];
  const actor = version.preApprovedBy;
  await db.transaction(async (tx) => {
    if (newer.length) {
      await tx
        .update(documentVersions)
        .set({ approvalStatus: "aprovado", approvedBy: actor, approvedAt: new Date(), validityStatus: "historico", validUntil: version.validUntil ?? dayBefore(newer[0].validFrom!) })
        .where(eq(documentVersions.id, versionId));
      await tx.insert(documentApprovals).values({ versionId, decision: "aprovado", comment: "Aprovada automaticamente (lista da página da seguradora; leitura apta). Versão anterior: histórico.", decidedBy: actor });
      return;
    }
    await tx
      .update(documentVersions)
      .set({ approvalStatus: "aprovado", approvedBy: actor, approvedAt: new Date(), validityStatus: "vigente" })
      .where(eq(documentVersions.id, versionId));
    await tx.insert(documentApprovals).values({ versionId, decision: "aprovado", comment: "Aprovada automaticamente (lista da página da seguradora; leitura apta).", decidedBy: actor });
    if (from) {
      await tx
        .update(documentVersions)
        .set({ validUntil: dayBefore(from) })
        .where(
          and(
            eq(documentVersions.documentId, version.documentId),
            ne(documentVersions.id, versionId),
            eq(documentVersions.validityStatus, "vigente"),
            isNull(documentVersions.validUntil),
            or(isNull(documentVersions.validFrom), lt(documentVersions.validFrom, from)),
          ),
        );
    }
    const marked = await tx
      .update(documentVersions)
      .set({ validityStatus: "historico" })
      .where(
        and(
          eq(documentVersions.documentId, version.documentId),
          ne(documentVersions.id, versionId),
          eq(documentVersions.validityStatus, "vigente"),
          from ? or(isNull(documentVersions.validFrom), lt(documentVersions.validFrom, from)) : sql`true`,
        ),
      )
      .returning({ id: documentVersions.id });
    if (marked.length) {
      await tx.insert(documentApprovals).values(
        marked.map((m) => ({ versionId: m.id, decision: "historico" as const, comment: "Substituída por versão mais recente aprovada.", decidedBy: actor })),
      );
    }
  });
  await db.insert(auditLogs).values({
    action: "document.auto_approve",
    actorUserId: actor,
    targetType: "document_version",
    targetId: versionId,
    details: { validFrom: from, historical: newer.length > 0 },
  });
  return "aprovada";
}
