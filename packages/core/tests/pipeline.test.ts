/**
 * Processamento completo com as ferramentas reais (qpdf, poppler, Tesseract) e o banco de testes.
 */
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  documentChunks,
  documentPages,
  documentProcessingJobs,
  documents,
  documentVersions,
  getDb,
  getPool,
  insuranceLines,
  insurers,
} from "@paluama/db";
import { processVersion } from "../src/processing/index";
import { saveOriginal, sha256, storageRoot } from "../src/storage";

const fixture = (name: string) => path.join(import.meta.dirname, "fixtures", name);
let documentId: string;

beforeAll(async () => {
  await rm(storageRoot(), { recursive: true, force: true });
});

beforeEach(async () => {
  const db = getDb();
  await db.execute(sql`TRUNCATE insurers, insurance_lines, insurance_modalities, insurance_products,
    documents, document_products, document_versions, document_pages, document_chunks,
    document_processing_jobs, document_approvals RESTART IDENTITY CASCADE`);
  const [insurer] = await db.insert(insurers).values({ name: "Seguradora Exemplo" }).returning();
  const [line] = await db.insert(insuranceLines).values({ name: "Empresarial" }).returning();
  const [doc] = await db
    .insert(documents)
    .values({ insurerId: insurer.id, lineId: line.id, documentType: "condicoes_gerais", title: "Empresarial Mais" })
    .returning();
  documentId = doc.id;
});

afterAll(async () => {
  await getPool().end();
});

async function addVersion(name: string) {
  const buffer = await readFile(fixture(name));
  const hash = sha256(buffer);
  const storageKey = await saveOriginal(buffer, hash);
  const [version] = await getDb()
    .insert(documentVersions)
    .values({ documentId, versionLabel: "1.0", originalFilename: name, sha256: hash, fileSize: buffer.length, storageKey })
    .returning();
  return version.id;
}

async function load(versionId: string) {
  const db = getDb();
  const version = await db.query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
  const pages = await db.select().from(documentPages).where(eq(documentPages.versionId, versionId)).orderBy(asc(documentPages.pageNumber));
  const chunks = await db.select().from(documentChunks).where(eq(documentChunks.versionId, versionId)).orderBy(asc(documentChunks.chunkIndex));
  return { version: version!, pages, chunks };
}

describe("processamento de PDFs", () => {
  it("PDF digital: texto por página, número impresso, cláusulas, tabela e trechos pesquisáveis", async () => {
    const id = await addVersion("digital.pdf");
    expect(await processVersion(id)).toBe("processado");
    const { version, pages, chunks } = await load(id);

    expect(version.processingStatus).toBe("processado");
    expect(version.approvalStatus).toBe("aguardando_revisao");
    expect(version.pageCount).toBe(3);
    expect(pages.map((p) => p.extractionMethod)).toEqual(["texto_digital", "texto_digital", "texto_digital"]);
    // Página física 1 tem "Página 3" impresso no rodapé.
    expect(pages.map((p) => p.printedPageLabel)).toEqual(["3", "4", "5"]);
    expect(pages[2].flags).toContain("possivel_tabela");
    expect(version.qualityStatus).toBe("apto_com_ressalvas");

    const titles = chunks.map((c) => c.sectionTitle);
    expect(titles).toEqual(
      expect.arrayContaining(["CLÁUSULA 5 – RISCOS EXCLUÍDOS", "CLÁUSULA 3 – COBERTURAS ADICIONAIS › 3.2 Alagamento e inundação"]),
    );
    const exclusions = chunks.find((c) => c.sectionTitle === "CLÁUSULA 5 – RISCOS EXCLUÍDOS")!;
    expect(exclusions.pageStart).toBe(2);
    expect(exclusions.contextHeader).toContain("Seguradora Exemplo › Empresarial › Condições gerais: Empresarial Mais (versão 1.0)");

    // Busca textual em português (com variação de palavras).
    const found = await getDb().execute<{ page_start: number }>(
      sql`SELECT page_start FROM document_chunks WHERE version_id = ${id}
          AND search_vector @@ websearch_to_tsquery('portuguese', 'danos elétricos') ORDER BY chunk_index`,
    );
    expect(found.rows.map((r) => r.page_start)).toContain(2);

    const [job] = await getDb().select().from(documentProcessingJobs).where(eq(documentProcessingJobs.versionId, id));
    expect(job.status).toBe("concluido");
    expect(job.log.map((s) => s.step)).toEqual(
      expect.arrayContaining(["senha", "integridade", "conteudo_ativo", "paginas", "texto_digital", "trechos"]),
    );
  });

  it("PDF digitalizado: OCR em português com confiança registrada", async () => {
    const id = await addVersion("digitalizado.pdf");
    expect(await processVersion(id)).toBe("processado");
    const { version, pages, chunks } = await load(id);
    expect(pages.map((p) => p.extractionMethod)).toEqual(["ocr", "ocr"]);
    for (const p of pages) expect(p.ocrConfidence).toBeGreaterThan(60);
    expect(pages[0].text).toMatch(/OBJETO DO SEGURO/);
    expect(pages[1].text).toMatch(/RISCOS EXCLU[ÍI]DOS/);
    expect(version.qualitySummary?.ocrPages).toBe(2);
    expect(chunks.length).toBeGreaterThan(0);
    expect(version.qualityStatus).not.toBe("falha_critica");
  });

  it("PDF ilegível: falha crítica, sem inventar texto", async () => {
    const id = await addVersion("ilegivel.pdf");
    expect(await processVersion(id)).toBe("processado");
    const { version, chunks } = await load(id);
    expect(version.qualityStatus).toBe("falha_critica");
    expect(chunks).toHaveLength(0);
    expect(version.qualitySummary?.messages[0]).toMatch(/Falha crítica/);
  });

  it.each([
    ["corrompido.pdf", /corrompido/],
    ["com-senha.pdf", /senha/],
    ["com-javascript.pdf", /conteúdo ativo/],
    ["nao-e-pdf.pdf", /corrompido|estrutura/],
  ])("%s é recusado com explicação", async (name, message) => {
    const id = await addVersion(name);
    expect(await processVersion(id)).toBe("rejeitado");
    const { version, pages } = await load(id);
    expect(version.processingStatus).toBe("erro");
    expect(version.processingError).toMatch(message);
    expect(pages).toHaveLength(0);
  });

  it("reprocessar substitui páginas e trechos e volta para revisão", async () => {
    const id = await addVersion("digital.pdf");
    await processVersion(id);
    await getDb().update(documentVersions).set({ approvalStatus: "aprovado" }).where(eq(documentVersions.id, id));
    await processVersion(id);
    const { version, pages } = await load(id);
    expect(pages).toHaveLength(3);
    expect(version.approvalStatus).toBe("aguardando_revisao");
    expect(version.processingAttempts).toBe(2);
  });
});
