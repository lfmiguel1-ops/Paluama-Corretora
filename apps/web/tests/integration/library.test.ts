import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { auditLogs, documentApprovals, documentVersions, getDb } from "@paluama/db";
import { processVersion } from "@paluama/core/processing";
import { saveInsurer, saveLine, saveModality, saveProduct, catalogOptions } from "@/lib/server/library/catalog";
import {
  addVersion,
  approveVersion,
  createDocumentWithFile,
  rejectVersion,
  requestReprocess,
  updateValidity,
  versionForDownload,
} from "@/lib/server/library/documents";
import { LibraryError } from "@/lib/server/library/common";
import { createActiveUser, seedAdmin } from "../helpers";

const fixtures = path.resolve(import.meta.dirname, "../../../../packages/core/tests/fixtures");
const file = async (name: string, as = name) => ({ name: as, bytes: new Uint8Array(await readFile(path.join(fixtures, name))) });

async function setupCatalog() {
  const admin = await seedAdmin();
  const insurerId = await saveInsurer({ name: "Seguradora Alfa", susepCode: "12345" }, admin);
  const lineId = await saveLine({ name: "Empresarial" }, admin);
  const modalityId = await saveModality({ lineId, name: "Comércio e serviços" }, admin);
  const productId = await saveProduct({ insurerId, lineId, modalityId, name: "Alfa Empresa" }, admin);
  return { admin, insurerId, lineId, modalityId, productId };
}

async function jobsInQueue(versionId: string) {
  const r = await getDb().execute<{ n: string }>(
    sql`SELECT count(*)::text AS n FROM pgboss.job WHERE name = 'processar-documento' AND data->>'versionId' = ${versionId}`,
  );
  return Number(r.rows[0].n);
}

describe("catálogo", () => {
  it("cadastra seguradora, ramo, modalidade e produto, sem duplicar nomes", async () => {
    const { admin, insurerId, lineId } = await setupCatalog();
    await expect(saveInsurer({ name: "seguradora alfa" }, admin)).rejects.toThrow(/Já existe/);
    await expect(saveLine({ name: "EMPRESARIAL" }, admin)).rejects.toThrow(/Já existe/);
    // Acento, espaço ou erro de digitação pequeno também contam como o mesmo nome.
    await expect(saveLine({ name: " Empresárial " }, admin)).rejects.toThrow(/Já existe o ramo "Empresarial"/);
    await expect(saveLine({ name: "Empresaral" }, admin)).rejects.toThrow(/Já existe o ramo "Empresarial"/);
    await expect(saveInsurer({ name: "Seguradora Alfaa" }, admin)).rejects.toThrow(/Já existe a seguradora/);
    // Nomes curtos e diferentes continuam permitidos; editar o próprio ramo também.
    await saveLine({ name: "Vida" }, admin);
    await saveLine({ name: "Auto" }, admin);
    await saveLine({ name: "Empresarial", description: "Empresas" }, admin, lineId);
    await expect(saveProduct({ insurerId, lineId, name: "alfa empresa" }, admin)).rejects.toThrow(/já tem o produto/);
    const options = await catalogOptions();
    expect(options.lines.find((l) => l.name === "Empresarial")!.modalities.map((m) => m.name)).toEqual(["Comércio e serviços"]);
    expect(options.products.map((p) => p.name)).toEqual(["Alfa Empresa"]);
  });

  it("modalidade precisa ser do mesmo ramo do produto", async () => {
    const { admin, insurerId, modalityId } = await setupCatalog();
    const otherLine = await saveLine({ name: "Residencial" }, admin);
    await expect(saveProduct({ insurerId, lineId: otherLine, modalityId, name: "Casa" }, admin)).rejects.toThrow(/modalidade/);
  });

  it("funcionário não altera o catálogo", async () => {
    const { admin } = await setupCatalog();
    const employee = await createActiveUser(admin);
    await expect(saveInsurer({ name: "Beta" }, { id: employee.id, role: "funcionario" })).rejects.toBeInstanceOf(LibraryError);
  });
});

describe("envio de documentos", () => {
  it("recebe o PDF, guarda o original, enfileira o processamento e registra auditoria", async () => {
    const c = await setupCatalog();
    const { documentId, versionId } = await createDocumentWithFile(
      { insurerId: c.insurerId, lineId: c.lineId, modalityId: c.modalityId, documentType: "condicoes_gerais", title: "Alfa Empresa – CG", productIds: [c.productId] },
      { versionLabel: "1.0", publishedAt: "2025-03-01" },
      await file("digital.pdf"),
      c.admin,
    );
    const version = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
    expect(version).toMatchObject({ documentId, processingStatus: "recebido", approvalStatus: "aguardando_revisao", validityStatus: "nao_confirmada" });
    expect(version!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(version!.storageKey).toBe(`originais/${version!.sha256.slice(0, 2)}/${version!.sha256}.pdf`);
    expect(await jobsInQueue(versionId)).toBe(1);
    const audit = await getDb().query.auditLogs.findFirst({ where: eq(auditLogs.action, "document.upload") });
    expect(audit?.targetId).toBe(versionId);
  });

  it("recusa arquivo duplicado, não-PDF e extensão errada", async () => {
    const c = await setupCatalog();
    const doc = { insurerId: c.insurerId, lineId: c.lineId, documentType: "condicoes_gerais" as const, title: "Documento A" };
    await createDocumentWithFile(doc, { versionLabel: "1" }, await file("digital.pdf"), c.admin);
    await expect(createDocumentWithFile(doc, { versionLabel: "2" }, await file("digital.pdf", "outro-nome.pdf"), c.admin)).rejects.toThrow(
      /já está na biblioteca: "Documento A", versão 1/,
    );
    await expect(createDocumentWithFile(doc, { versionLabel: "1" }, await file("nao-e-pdf.pdf"), c.admin)).rejects.toThrow(/não é um PDF/);
    await expect(createDocumentWithFile(doc, { versionLabel: "1" }, await file("digital.pdf", "contrato.docx"), c.admin)).rejects.toThrow(/\.pdf/);
  });

  it("produto de outra seguradora não pode ser vinculado", async () => {
    const c = await setupCatalog();
    const other = await saveInsurer({ name: "Beta" }, c.admin);
    await expect(
      createDocumentWithFile(
        { insurerId: other, lineId: c.lineId, documentType: "condicoes_gerais", title: "Doc", productIds: [c.productId] },
        { versionLabel: "1" },
        await file("digital.pdf"),
        c.admin,
      ),
    ).rejects.toThrow(/mesma seguradora/);
  });
});

describe("revisão, aprovação e vigência", () => {
  async function processedDocument() {
    const c = await setupCatalog();
    const { documentId, versionId } = await createDocumentWithFile(
      { insurerId: c.insurerId, lineId: c.lineId, documentType: "condicoes_gerais", title: "Alfa Empresa – CG" },
      { versionLabel: "1.0" },
      await file("digital.pdf"),
      c.admin,
    );
    await processVersion(versionId);
    return { ...c, documentId, versionId };
  }

  it("não aprova antes do processamento nem documento com falha crítica", async () => {
    const c = await setupCatalog();
    const { versionId } = await createDocumentWithFile(
      { insurerId: c.insurerId, lineId: c.lineId, documentType: "condicoes_gerais", title: "Ilegível" },
      { versionLabel: "1" },
      await file("ilegivel.pdf"),
      c.admin,
    );
    await expect(approveVersion(versionId, { validityStatus: "vigente" }, c.admin)).rejects.toThrow(/processamento terminar/);
    await processVersion(versionId);
    await expect(approveVersion(versionId, { validityStatus: "vigente" }, c.admin)).rejects.toThrow(/falha crítica/);
  });

  it("nova versão aprovada só torna a anterior histórica quando o revisor pede", async () => {
    const d = await processedDocument();
    await approveVersion(d.versionId, { validityStatus: "vigente", validFrom: "2024-01-01" }, d.admin);

    const scanned = await addVersion(d.documentId, { versionLabel: "2.0" }, await file("digitalizado.pdf"), d.admin);
    await processVersion(scanned.versionId);
    // Sem pedir: a versão 1.0 continua vigente.
    await approveVersion(scanned.versionId, { validityStatus: "vigente" }, d.admin);
    let v1 = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, d.versionId) });
    expect(v1?.validityStatus).toBe("vigente");

    // Com o pedido explícito numa terceira versão, as anteriores vigentes viram histórico.
    await updateValidity(scanned.versionId, { validityStatus: "nao_confirmada" }, d.admin);
    await getDb().update(documentVersions).set({ approvalStatus: "aguardando_revisao" }).where(eq(documentVersions.id, scanned.versionId));
    const result = await approveVersion(scanned.versionId, { validityStatus: "vigente", markPreviousHistorical: true }, d.admin);
    expect(result.markedHistorical).toBe(1);
    v1 = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, d.versionId) });
    expect(v1?.validityStatus).toBe("historico");
    const history = await getDb().select().from(documentApprovals).where(eq(documentApprovals.versionId, d.versionId));
    expect(history.map((h) => h.decision)).toEqual(expect.arrayContaining(["aprovado", "historico"]));
  });

  it("remover da consulta sem motivo é aceito; reprocessar tira da consulta durante a leitura", async () => {
    const d = await processedDocument();
    await rejectVersion(d.versionId, "", d.admin);
    expect(await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, d.versionId) })).toMatchObject({ approvalStatus: "rejeitado" });
    await approveVersion(d.versionId, { validityStatus: "vigente" }, d.admin);
    await requestReprocess(d.versionId, d.admin);
    const v = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, d.versionId) });
    expect(v).toMatchObject({ processingStatus: "recebido", approvalStatus: "aguardando_revisao" });
    await expect(requestReprocess(d.versionId, d.admin)).rejects.toThrow(/já está na fila/);
  });

  it("gestor aprova; funcionário não aprova e só abre PDF aprovado", async () => {
    const d = await processedDocument();
    const manager = await createActiveUser(d.admin, { role: "gestor_documental" });
    const employee = await createActiveUser(d.admin, { role: "funcionario" });
    await expect(approveVersion(d.versionId, { validityStatus: "vigente" }, { id: employee.id, role: "funcionario" })).rejects.toThrow(/permissão/);
    expect(await versionForDownload(d.versionId, "funcionario")).toBeNull();
    expect(await versionForDownload(d.versionId, "gestor_documental")).toMatchObject({ version: { id: d.versionId } });
    await approveVersion(d.versionId, { validityStatus: "vigente" }, { id: manager.id, role: "gestor_documental" });
    expect(await versionForDownload(d.versionId, "funcionario")).toMatchObject({ version: { id: d.versionId } });
  });

  it("quarentena: PDF ainda não verificado (ou reprovado na verificação) não é entregue nem ao gestor", async () => {
    const d = await processedDocument();
    await getDb().update(documentVersions).set({ processingStatus: "recebido" }).where(eq(documentVersions.id, d.versionId));
    expect(await versionForDownload(d.versionId, "gestor_documental")).toEqual({ blocked: expect.stringContaining("depois da verificação automática") });
    await getDb().update(documentVersions).set({ processingStatus: "erro" }).where(eq(documentVersions.id, d.versionId));
    expect(await versionForDownload(d.versionId, "administrador")).toEqual({ blocked: expect.stringContaining("não passou na verificação") });
  });
});
