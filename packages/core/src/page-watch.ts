/**
 * Acompanhamento das páginas de condições gerais das seguradoras.
 *
 * As seguradoras costumam publicar cada atualização como um PDF NOVO (outro nome), mantendo os antigos
 * na página. Por isso o sistema vigia a PÁGINA, não o arquivo:
 *  1. lê a página (só o HTML) e compara a lista de PDFs com a lista guardada no banco;
 *  2. na primeira leitura, tudo o que já existe fica como "conhecido" (nada é baixado);
 *  3. depois, cada PDF novo que bate com uma regra (filtro de texto) é baixado e vira uma nova versão
 *     do documento, "aguardando revisão". Os que não batem ficam como "novo" para o gestor decidir;
 *  4. PDFs já importados são conferidos com "mudou?" (ETag/Last-Modified), sem baixar o arquivo.
 * Nada é aprovado, substituído ou marcado como histórico sozinho.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  auditLogs,
  documents,
  documentVersions,
  getDb,
  insurers,
  sourcePageLinks,
  sourcePageRules,
  sourcePages,
  users,
  type SourceLinkStatus,
} from "@paluama/db";
import { escapeHtml, sendCoreMail } from "./mailer";
import { enqueueProcessing } from "./queue";
import { extractPdfLinks, filenameFromUrl, looksLikePdf, maxDownloadBytes, safeFetch, testHostsFromEnv, UrlRejectedError } from "./safe-fetch";
import { saveOriginal, sha256 } from "./storage";

const PAGE_MAX_BYTES = 10 * 1024 * 1024;

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function decodedName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
}

/** Todas as palavras do filtro aparecem no texto do link ou no nome do arquivo (sem acentos). */
export function matchesFilter(filter: string, linkText: string, url: string): boolean {
  const words = plain(filter).split(" ").filter(Boolean);
  if (!words.length) return false;
  const haystack = ` ${plain(`${linkText} ${decodedName(url)}`)} `;
  return words.every((w) => haystack.includes(w));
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
  /** Primeira leitura: a lista atual foi guardada como referência, sem baixar nada. */
  baseline: boolean;
  totalLinks: number;
  imported: Array<{ text: string; url: string; versionId: string; documentTitle: string }>;
  unmatched: Array<{ text: string; url: string }>;
  changed: number;
  failures: Array<{ text: string; url: string; error: string }>;
}

/** Importa um link específico como nova versão de um documento (usado pelo gestor e pela verificação). */
export async function importLink(linkId: string, documentId: string, actorId: string | null): Promise<{ versionId: string; duplicate: boolean }> {
  const db = getDb();
  const link = await db.query.sourcePageLinks.findFirst({ where: eq(sourcePageLinks.id, linkId) });
  if (!link) throw new UrlRejectedError("Link não encontrado.");
  try {
    const file = await downloadPdf(link.url);
    const created = await createVersionFromBytes({
      documentId,
      versionLabel: versionLabelFor(link.linkText, link.url),
      bytes: file.bytes,
      url: link.url,
      finalUrl: file.finalUrl,
      uploadedBy: actorId,
    });
    await db
      .update(sourcePageLinks)
      .set({ status: "importado", documentId, versionId: created.versionId, etag: file.etag, lastModified: file.lastModified, sha256: sha256(file.bytes), error: null, checkedAt: new Date() })
      .where(eq(sourcePageLinks.id, linkId));
    return created;
  } catch (error) {
    await db.update(sourcePageLinks).set({ status: "erro", documentId, error: errorText(error), checkedAt: new Date() }).where(eq(sourcePageLinks.id, linkId));
    throw error;
  }
}

/** Lê a página, registra os PDFs, importa os novos que batem com as regras e confere os já importados. */
export async function checkPage(pageId: string, opts: { notify?: boolean } = {}): Promise<PageCheckResult> {
  const db = getDb();
  const page = await db.query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
  if (!page) throw new Error("Página não encontrada.");
  // Primeira leitura BEM-SUCEDIDA = referência. Não basta "já tentou ler": se a primeira tentativa
  // falhou (site fora do ar), a próxima ainda é a referência, senão os PDFs antigos seriam baixados como novos.
  const [{ n: knownCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId));
  const baseline = knownCount === 0;
  const result: PageCheckResult = { status: "ok", baseline, totalLinks: 0, imported: [], unmatched: [], changed: 0, failures: [] };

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

  const known = new Map((await db.select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId))).map((l) => [l.url, l]));
  const rules = await db
    .select({ documentId: sourcePageRules.documentId, filter: sourcePageRules.linkFilter, title: documents.title })
    .from(sourcePageRules)
    .innerJoin(documents, eq(documents.id, sourcePageRules.documentId))
    .where(eq(sourcePageRules.pageId, pageId));
  const ruleFor = (text: string, url: string) =>
    rules.filter((r) => matchesFilter(r.filter, text, url)).sort((a, b) => plain(b.filter).length - plain(a.filter).length)[0];

  const now = new Date();
  const seen: string[] = [];
  for (const link of links) {
    const existing = known.get(link.url);
    if (existing) {
      seen.push(existing.id);
      continue;
    }
    const rule = baseline ? undefined : ruleFor(link.text, link.url);
    const status: SourceLinkStatus = baseline ? "conhecido" : "novo";
    const [row] = await db
      .insert(sourcePageLinks)
      .values({ pageId, url: link.url, linkText: link.text.slice(0, 300), status, documentId: rule?.documentId ?? null, firstSeenAt: now, lastSeenAt: now })
      .onConflictDoNothing()
      .returning({ id: sourcePageLinks.id });
    if (!row || baseline) continue;
    if (!rule) {
      result.unmatched.push({ text: link.text, url: link.url });
      continue;
    }
    try {
      const created = await importLink(row.id, rule.documentId, page.createdBy);
      if (!created.duplicate) result.imported.push({ text: link.text, url: link.url, versionId: created.versionId, documentTitle: rule.title });
    } catch (error) {
      result.failures.push({ text: link.text, url: link.url, error: errorText(error) });
    }
  }
  if (seen.length) await db.update(sourcePageLinks).set({ lastSeenAt: now }).where(inArray(sourcePageLinks.id, seen));

  // PDFs já importados: o arquivo no mesmo endereço mudou? Pergunta sem baixar quando o site informa
  // ETag/Last-Modified; quando não informa, baixa e compara o código de integridade (sha256).
  const imported = await db
    .select()
    .from(sourcePageLinks)
    .where(and(eq(sourcePageLinks.pageId, pageId), eq(sourcePageLinks.status, "importado")));
  for (const link of imported) {
    if (!link.documentId) continue;
    if (result.imported.some((i) => i.url === link.url)) continue;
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
          result.changed += 1;
          const doc = await db.query.documents.findFirst({ where: eq(documents.id, link.documentId) });
          result.imported.push({ text: `${link.linkText} (arquivo alterado no mesmo endereço)`, url: link.url, versionId: created.versionId, documentTitle: doc?.title ?? "" });
        }
        await db.update(sourcePageLinks).set({ versionId: created.versionId, sha256: hash }).where(eq(sourcePageLinks.id, link.id));
      }
      await db.update(sourcePageLinks).set({ etag: file.etag, lastModified: file.lastModified, checkedAt: now, error: null }).where(eq(sourcePageLinks.id, link.id));
    } catch (error) {
      await db.update(sourcePageLinks).set({ error: errorText(error), checkedAt: now }).where(eq(sourcePageLinks.id, link.id));
    }
  }

  await db.update(sourcePages).set({ lastCheckedAt: now, lastStatus: "ok", lastError: null }).where(eq(sourcePages.id, pageId));
  await db.insert(auditLogs).values({
    action: "document.page_check",
    targetType: "source_page",
    targetId: pageId,
    details: { baseline, links: links.length, imported: result.imported.length, unmatched: result.unmatched.length, changed: result.changed, failures: result.failures.length },
  });
  if (opts.notify !== false && (result.imported.length || result.unmatched.length || result.failures.length)) {
    await notifyTeam(page, result).catch((error) => console.error("[páginas] aviso por e-mail falhou", error));
  }
  return result;
}

async function notifyTeam(page: typeof sourcePages.$inferSelect, r: PageCheckResult) {
  const db = getDb();
  const insurer = await db.query.insurers.findFirst({ where: eq(insurers.id, page.insurerId) });
  const team = await db
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.status, "ativo"), inArray(users.role, ["administrador", "gestor_documental"])));
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const lines: string[] = [];
  if (r.imported.length) {
    lines.push("Novas versões baixadas e aguardando revisão (ainda NÃO estão nas respostas):");
    for (const i of r.imported) lines.push(`- ${i.documentTitle}: ${i.text}`);
  }
  if (r.unmatched.length) {
    lines.push("", "PDFs novos na página que não correspondem a nenhum documento cadastrado:");
    for (const u of r.unmatched.slice(0, 30)) lines.push(`- ${u.text || u.url}`);
  }
  if (r.failures.length) {
    lines.push("", "Falhas ao baixar:");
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
export async function checkAllPages(): Promise<{ pages: number; imported: number; errors: number }> {
  const pages = await getDb().select({ id: sourcePages.id }).from(sourcePages).where(eq(sourcePages.active, true)).orderBy(desc(sourcePages.createdAt));
  let imported = 0;
  let errors = 0;
  for (const p of pages) {
    try {
      const r = await checkPage(p.id);
      imported += r.imported.length;
      if (r.status === "erro") errors += 1;
    } catch (error) {
      errors += 1;
      console.error("[páginas] falha ao verificar", p.id, error);
    }
  }
  return { pages: pages.length, imported, errors };
}
