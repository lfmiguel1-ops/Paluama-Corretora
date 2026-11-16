import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentVersions, getDb, sourcePageLinks } from "@paluama/db";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import { createDocumentWithFile } from "@/lib/server/library/documents";
import { addRule, checkSourcePageNow, createSourcePage, getSourcePage, ignoreSourceLink, importSourceLink, sourcePageAlerts } from "@/lib/server/library/source-pages";
import { createActiveUser, seedAdmin } from "../helpers";
import { fixturesDir } from "../library-fixtures";

/** Site de seguradora simulado: nenhum PDF real é baixado. */
let links: Array<{ href: string; text: string }> = [];
let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/condicoes") {
      return res.writeHead(200, { "content-type": "text/html" }).end(links.map((l) => `<a href="${l.href}">${l.text}</a>`).join(" "));
    }
    if (req.url?.endsWith(".pdf")) {
      const file = req.url.includes("novo") ? "digitalizado.pdf" : "digital.pdf";
      return res.writeHead(200, { "content-type": "application/pdf", etag: `"${file}"` }).end(readFileSync(path.join(fixturesDir, file)));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function setup() {
  const admin = await seedAdmin();
  const lineId = await saveLine({ name: "Residencial" }, admin);
  const insurerId = await saveInsurer({ name: "Seguradora Simulada" }, admin);
  const otherInsurer = await saveInsurer({ name: "Outra Seguradora" }, admin);
  const { documentId } = await createDocumentWithFile(
    { insurerId, lineId, documentType: "condicoes_gerais", title: "Residencial Essencial" },
    { versionLabel: "antiga" },
    { name: "x.pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4 conteúdo de teste diferente")) },
    admin,
  );
  const { documentId: otherDoc } = await createDocumentWithFile(
    { insurerId: otherInsurer, lineId, documentType: "condicoes_gerais", title: "Doc de outra" },
    { versionLabel: "1" },
    { name: "y.pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4 outro conteúdo")) },
    admin,
  );
  links = [{ href: "/cg/cg-resid-essencial-ago-25.pdf", text: "DOWNLOAD" }, { href: "/cg/cg-resid-facil-ago-25.pdf", text: "DOWNLOAD" }];
  return { admin, insurerId, documentId, otherDoc };
}

describe("páginas das seguradoras (tela do gestor)", () => {
  it("cadastra a página e faz a primeira leitura sem baixar; depois baixa só o novo da regra", async () => {
    const { admin, insurerId, documentId } = await setup();
    const { pageId, first } = await createSourcePage({ insurerId, name: "Condições — Residencial", url: `${base}/condicoes` }, admin);
    expect(first).toMatchObject({ baseline: true, totalLinks: 2 });
    await addRule(pageId, { documentId, linkFilter: "essencial" }, admin);

    links.unshift({ href: "/cg/cg-resid-essencial-novo-nov-26.pdf", text: "DOWNLOAD" }, { href: "/cg/cg-resid-veraneio-novo.pdf", text: "DOWNLOAD" });
    const r = await checkSourcePageNow(pageId, admin);
    expect(r.imported).toHaveLength(1);
    expect(r.unmatched).toHaveLength(1);
    const versions = await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, documentId));
    expect(versions.map((v) => v.versionLabel).sort()).toEqual(["antiga", "cg-resid-essencial-novo-nov-26"]);
    expect(await sourcePageAlerts()).toEqual({ novos: 1, aguardando: 1 });

    const detail = await getSourcePage(pageId);
    const novo = detail!.links.find((l) => l.status === "novo")!;
    await ignoreSourceLink(novo.id, admin);
    expect(await sourcePageAlerts()).toEqual({ novos: 0, aguardando: 1 });
  });

  it("o gestor baixa uma versão antiga da página para o sinistro", async () => {
    const { admin, insurerId, documentId } = await setup();
    const { pageId } = await createSourcePage({ insurerId, name: "Condições", url: `${base}/condicoes` }, admin);
    const [old] = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.url, `${base}/cg/cg-resid-essencial-ago-25.pdf`));
    const r = await importSourceLink(old.id, documentId, admin);
    expect(r.duplicate).toBe(false);
    const [v] = await getDb().select().from(documentVersions).where(eq(documentVersions.id, r.versionId));
    expect(v).toMatchObject({ approvalStatus: "aguardando_revisao", sourceType: "url" });
    expect(pageId).toBeTruthy();
  });

  it("regras e importações só com documento da mesma seguradora; endereço interno recusado; funcionário sem acesso", async () => {
    const { admin, insurerId, otherDoc } = await setup();
    const { pageId } = await createSourcePage({ insurerId, name: "Condições", url: `${base}/condicoes` }, admin);
    await expect(addRule(pageId, { documentId: otherDoc, linkFilter: "essencial" }, admin)).rejects.toThrow("mesma seguradora");
    await expect(createSourcePage({ insurerId, name: "Condições", url: `${base}/condicoes` }, admin)).rejects.toThrow("já está cadastrada");
    await expect(createSourcePage({ insurerId, name: "Interna", url: "http://192.168.0.10/condicoes" }, admin)).rejects.toThrow();
    const func = await createActiveUser(admin, { role: "funcionario" });
    await expect(checkSourcePageNow(pageId, { id: func.id, role: func.role })).rejects.toThrow("permissão");
  });
});
