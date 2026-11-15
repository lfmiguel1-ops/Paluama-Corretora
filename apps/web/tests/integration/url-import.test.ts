import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentSources, documentVersions, getDb } from "@paluama/db";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import { checkSourceNow, importDocumentFromUrl, importVersionFromUrl, inspectUrl } from "@/lib/server/library/url-import";
import { createActiveUser, seedAdmin } from "../helpers";
import { fixturesDir } from "../library-fixtures";

let server: http.Server;
let base = "";
let currentPdf = "digital.pdf";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/condicoes/cg-empresa.pdf") {
      return res.writeHead(200, { "content-type": "application/pdf" }).end(readFileSync(path.join(fixturesDir, currentPdf)));
    }
    if (req.url === "/condicoes-gerais") {
      return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
        '<h1>Condições gerais</h1><a href="/condicoes/cg-empresa.pdf">Empresarial – Condições Gerais</a><a href="/contato">Contato</a>',
      );
    }
    if (req.url === "/imagem") return res.writeHead(200, { "content-type": "image/png" }).end(Buffer.from([137, 80, 78, 71]));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function catalog() {
  const admin = await seedAdmin();
  const lineId = await saveLine({ name: "Empresarial" }, admin);
  const insurerId = await saveInsurer({ name: "Seguradora Ômega" }, admin);
  return { admin, doc: { insurerId, lineId, documentType: "condicoes_gerais" as const, title: "CG Empresa" } };
}

describe("importação por URL", () => {
  it("página da seguradora: lista os PDFs para escolher", async () => {
    const { admin } = await catalog();
    const r = await inspectUrl(`${base}/condicoes-gerais`, admin);
    expect(r).toMatchObject({ kind: "html", links: [{ url: `${base}/condicoes/cg-empresa.pdf`, text: "Empresarial – Condições Gerais" }] });
    const pdf = await inspectUrl(`${base}/condicoes/cg-empresa.pdf`, admin);
    expect(pdf).toMatchObject({ kind: "pdf", filename: "cg-empresa.pdf" });
  });

  it("importa o PDF registrando origem, endereço final e data; monitora a origem", async () => {
    const { admin, doc } = await catalog();
    const url = `${base}/condicoes/cg-empresa.pdf`;
    const { versionId, documentId } = await importDocumentFromUrl(doc, { versionLabel: "2025" }, url, true, admin);
    const v = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
    expect(v).toMatchObject({ sourceType: "url", sourceUrl: url, sourceFinalUrl: url, originalFilename: "cg-empresa.pdf", processingStatus: "recebido" });
    expect(v?.sourceCapturedAt).toBeInstanceOf(Date);
    const [source] = await getDb().select().from(documentSources).where(eq(documentSources.documentId, documentId));
    expect(source).toMatchObject({ url, active: true });

    // Mesmo arquivo de novo: recusado como duplicado.
    await expect(importVersionFromUrl(documentId, { versionLabel: "2025b" }, url, true, admin)).rejects.toThrow(/já está na biblioteca/);
  });

  it("verificação da origem: avisa quando o arquivo mudou, sem trocar a versão aprovada", async () => {
    const { admin, doc } = await catalog();
    const url = `${base}/condicoes/cg-empresa.pdf`;
    currentPdf = "digital.pdf";
    const { documentId, versionId } = await importDocumentFromUrl(doc, { versionLabel: "1" }, url, true, admin);
    const [source] = await getDb().select().from(documentSources).where(eq(documentSources.documentId, documentId));
    expect(await checkSourceNow(source.id, admin)).toBe("igual");

    currentPdf = "digitalizado.pdf"; // a seguradora publicou outro arquivo no mesmo endereço
    expect(await checkSourceNow(source.id, admin)).toBe("alterado");
    const after = await getDb().query.documentSources.findFirst({ where: eq(documentSources.id, source.id) });
    expect(after?.changeDetectedAt).toBeInstanceOf(Date);
    const versions = await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, documentId));
    expect(versions.map((x) => x.id)).toEqual([versionId]); // nada foi substituído nem criado
    currentPdf = "digital.pdf";
  });

  it("recusa endereço que não é PDF, endereço interno e usuário sem permissão", async () => {
    const { admin, doc } = await catalog();
    await expect(importDocumentFromUrl(doc, { versionLabel: "1" }, `${base}/imagem`, false, admin)).rejects.toThrow(/não leva diretamente a um PDF/);
    await expect(importDocumentFromUrl(doc, { versionLabel: "1" }, "http://169.254.169.254/latest/meta-data", false, admin)).rejects.toThrow(/internos/);
    await expect(inspectUrl(`${base}/nada`, admin)).rejects.toThrow(/código 404/);
    const employee = await createActiveUser(admin, { role: "funcionario" });
    await expect(inspectUrl(`${base}/condicoes-gerais`, { id: employee.id, role: "funcionario" })).rejects.toThrow(/permissão/);
  });
});
