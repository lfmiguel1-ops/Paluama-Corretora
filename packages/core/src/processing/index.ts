/**
 * Processamento de uma versão de documento (executado pelo worker, em segundo plano):
 *
 *  1. Validação: integridade (qpdf), senha, conteúdo ativo (scripts/anexos)
 *  2. Contagem de páginas
 *  3. Texto digital por página; OCR (Tesseract, português) só nas páginas sem texto
 *  4. Análise por página: qualidade, tabelas, valores, número impresso
 *  5. Seções/cláusulas e trechos contextualizados (com páginas físicas)
 *  6. Veredito de qualidade → "Aguardando revisão" (nunca é aprovado automaticamente)
 */
import os from "node:os";
import { eq } from "drizzle-orm";
import {
  documentChunks,
  documentPages,
  documentProcessingJobs,
  documents,
  documentVersions,
  getDb,
  insuranceLines,
  insurers,
} from "@paluama/db";
import { DOCUMENT_TYPE_LABELS } from "../labels";
import { absolutePath } from "../storage";
import { analyzePage, buildChunks, needsOcr, summarizeQuality, type PageResult } from "./analysis";
import {
  checkActiveContent,
  checkIntegrity,
  checkPassword,
  countPages,
  extractDigitalText,
  ocrPage,
  PdfRejectedError,
  withWorkDir,
} from "./tools";

export * from "./analysis";
export { PdfRejectedError, parseTesseractTsv } from "./tools";

/** Limite de páginas por documento (proteção contra arquivos anormais). */
export const MAX_PAGES = Number(process.env.MAX_PDF_PAGES ?? 2000);

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

export type ProcessOutcome = "processado" | "rejeitado" | "ignorado";

export async function processVersion(versionId: string): Promise<ProcessOutcome> {
  const db = getDb();
  const version = await db.query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
  if (!version) return "ignorado";

  const [job] = await db
    .insert(documentProcessingJobs)
    .values({ versionId, status: "executando" })
    .returning({ id: documentProcessingJobs.id });
  const log: Array<{ step: string; ms: number; info?: string }> = [];
  const step = async <T>(name: string, fn: () => Promise<T>, info?: (r: T) => string): Promise<T> => {
    const start = Date.now();
    const result = await fn();
    log.push({ step: name, ms: Date.now() - start, info: info?.(result) });
    return result;
  };

  await db
    .update(documentVersions)
    .set({
      processingStatus: "em_processamento",
      processingError: null,
      processingStartedAt: new Date(),
      processingAttempts: version.processingAttempts + 1,
    })
    .where(eq(documentVersions.id, versionId));

  const file = absolutePath(version.storageKey);

  try {
    const result = await withWorkDir(async (workDir) => {
      // A senha vem primeiro: para o qpdf, um PDF com senha também "falha" na checagem de integridade.
      await step("senha", () => checkPassword(file));
      await step("integridade", () => checkIntegrity(file), (r) => (r.warnings ? "com avisos" : "ok"));
      await step("conteudo_ativo", () => checkActiveContent(file, workDir));
      const pageCount = await step("paginas", () => countPages(file), (n) => `${n} páginas`);
      if (pageCount === 0) throw new PdfRejectedError("O PDF não tem páginas.");
      if (pageCount > MAX_PAGES) {
        throw new PdfRejectedError(`O PDF tem ${pageCount} páginas; o limite é ${MAX_PAGES}. Divida o arquivo.`);
      }

      const digital = await step("texto_digital", () => extractDigitalText(file, pageCount));
      const toOcr = digital.map((t, i) => (needsOcr(t) ? i + 1 : 0)).filter(Boolean);
      const concurrency = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
      const ocrResults = await step(
        "ocr",
        () => mapLimit(toOcr, concurrency, (n) => ocrPage(file, n, workDir).then((r) => [n, r] as const)),
        () => `${toOcr.length} página(s)`,
      );
      const ocrByPage = new Map(ocrResults);

      const pages: Array<PageResult & { text: string }> = digital.map((digitalText, i) => {
        const pageNumber = i + 1;
        const ocr = ocrByPage.get(pageNumber);
        const text = ocr ? ocr.text : digitalText;
        const analysis = analyzePage({
          text,
          method: ocr ? "ocr" : "texto_digital",
          ocrConfidence: ocr?.confidence ?? null,
        });
        return { ...analysis, pageNumber, text: text.trim(), ocrConfidence: ocr?.confidence ?? null };
      });

      const { chunks, sectionCount } = await step("trechos", async () =>
        buildChunks(pages.filter((p) => p.extractionMethod !== "vazia")),
      );
      const quality = summarizeQuality(pages, chunks.length, sectionCount);
      return { pageCount, pages, chunks, quality };
    });

    // Cabeçalho de contexto de cada trecho: seguradora › ramo › documento › seção.
    const [meta] = await db
      .select({ insurer: insurers.name, line: insuranceLines.name, title: documents.title, type: documents.documentType })
      .from(documents)
      .innerJoin(insurers, eq(insurers.id, documents.insurerId))
      .innerJoin(insuranceLines, eq(insuranceLines.id, documents.lineId))
      .where(eq(documents.id, version.documentId));
    const baseHeader = `${meta.insurer} › ${meta.line} › ${DOCUMENT_TYPE_LABELS[meta.type]}: ${meta.title} (versão ${version.versionLabel})`;

    await db.transaction(async (tx) => {
      await tx.delete(documentChunks).where(eq(documentChunks.versionId, versionId));
      await tx.delete(documentPages).where(eq(documentPages.versionId, versionId));
      if (result.pages.length) {
        await tx.insert(documentPages).values(
          result.pages.map((p) => ({
            versionId,
            pageNumber: p.pageNumber,
            printedPageLabel: p.printedPageLabel,
            text: p.text,
            extractionMethod: p.extractionMethod,
            ocrConfidence: p.ocrConfidence,
            charCount: p.charCount,
            flags: p.flags,
          })),
        );
      }
      for (let i = 0; i < result.chunks.length; i += 200) {
        await tx.insert(documentChunks).values(
          result.chunks.slice(i, i + 200).map((c) => ({
            versionId,
            chunkIndex: c.chunkIndex,
            pageStart: c.pageStart,
            pageEnd: c.pageEnd,
            sectionTitle: c.sectionTitle,
            contextHeader: c.sectionTitle ? `${baseHeader} › ${c.sectionTitle}` : baseHeader,
            content: c.content,
            wordCount: c.wordCount,
          })),
        );
      }
      await tx
        .update(documentVersions)
        .set({
          processingStatus: "processado",
          processingError: null,
          processedAt: new Date(),
          pageCount: result.pageCount,
          qualityStatus: result.quality.status,
          qualitySummary: result.quality.summary,
          // Reprocessar sempre volta para revisão humana.
          approvalStatus: "aguardando_revisao",
          approvedAt: null,
          approvedBy: null,
        })
        .where(eq(documentVersions.id, versionId));
    });
    await db
      .update(documentProcessingJobs)
      .set({ status: "concluido", finishedAt: new Date(), log })
      .where(eq(documentProcessingJobs.id, job.id));
    return "processado";
  } catch (error) {
    const rejected = error instanceof PdfRejectedError;
    const message = rejected
      ? error.message
      : "Falha inesperada no processamento. O sistema tentará novamente; se persistir, avise o administrador.";
    await db
      .update(documentVersions)
      .set({ processingStatus: "erro", processingError: message })
      .where(eq(documentVersions.id, versionId));
    await db
      .update(documentProcessingJobs)
      .set({
        status: "erro",
        finishedAt: new Date(),
        log,
        error: rejected ? message : String((error as Error).message ?? error).slice(0, 1000),
      })
      .where(eq(documentProcessingJobs.id, job.id));
    if (rejected) return "rejeitado";
    throw error; // erro inesperado: a fila tenta de novo
  }
}
