import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentVersions, getDb, insurers, sourcePageLinks, sourcePages } from "@paluama/db";
import { downloadQueuedLinks } from "@paluama/core/page-watch";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import {
  approveSourceLinks,
  checkSourcePageNow,
  createSourcePage,
  getSourcePage,
  pageNameFromUrl,
  sourcePageAlerts,
  toggleIgnoreSourceLink,
} from "@/lib/server/library/source-pages";
import { createActiveUser, seedAdmin } from "../helpers";
import { fixturesDir } from "../library-fixtures";

/** Site de seguradora simulado: nenhum PDF real é baixado. */
let links: Array<{ href: string; text: string }> = [];
let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/condicoes/seguro-residencial") {
      return res.writeHead(200, { "content-type": "text/html" }).end(links.map((l) => `<a href="${l.href}">${l.text}</a>`).join(" "));
    }
    if (req.url?.endsWith(".pdf")) {
      const file = req.url.includes("essencial") ? "digitalizado.pdf" : "digital.pdf";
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
  const lineId = await saveLine({ name: "Residencial", keywords: ["Resid", " residencia ", "ab"] }, admin);
  const insurerId = await saveInsurer({ name: "Seguradora Simulada" }, admin);
  links = [
    { href: "/cg/cg-resid-essencial-ago-25.pdf", text: "DOWNLOAD" },
    { href: "/cg/cg-resid-essencial-mar-24.pdf", text: "DOWNLOAD" },
    { href: "/cg/cg-resid-facil-2019-01-10.pdf", text: "DOWNLOAD" },
    { href: "/cg/manual-do-cliente.pdf", text: "Manual do cliente" },
  ];
  return { admin, insurerId, lineId };
}

describe("páginas das seguradoras (tela do coordenador)", () => {
  it("sem ramo cadastrado a lista fica sem ramo; ao cadastrar o ramo, os PDFs listados recebem o ramo na hora", async () => {
    const admin = await seedAdmin();
    await saveInsurer({ name: "Seguradora Simulada" }, admin);
    links = [{ href: "/cg/cg-resid-essencial-ago-25.pdf", text: "DOWNLOAD" }];
    const { pageId } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    expect((await getSourcePage(pageId))!.links[0].lineId).toBeNull();
    const lineId = await saveLine({ name: "Residencial" }, admin);
    expect((await getSourcePage(pageId))!.links[0]).toMatchObject({ lineId, productName: "Essencial" });
  });

  it("seguradora informada só pelo nome: nova é cadastrada na hora; nome parecido reaproveita a existente", async () => {
    const { admin, insurerId } = await setup();
    const a = await createSourcePage({ insurerName: "  seguradora   SIMULADA ", url: `${base}/condicoes/seguro-residencial` }, admin);
    const b = await createSourcePage({ insurerName: "Seguradora Nova Ltda", url: `${base}/condicoes/outra` }, admin);
    const pages = await getDb().select().from(sourcePages);
    expect(pages.find((p) => p.id === a.pageId)?.insurerId).toBe(insurerId);
    const nova = await getDb().select().from(insurers).where(eq(insurers.name, "Seguradora Nova Ltda"));
    expect(nova).toHaveLength(1);
    expect(nova[0].legalName).toBeNull();
    expect(pages.find((p) => p.id === b.pageId)?.insurerId).toBe(nova[0].id);
    await expect(createSourcePage({ insurerName: " ", url: `${base}/condicoes/terceira` }, admin)).rejects.toThrow("Informe o nome da seguradora");
  });

  it("cadastro só com seguradora e endereço: monta a lista classificada, sem baixar", async () => {
    const { admin, lineId } = await setup();
    const { pageId, first } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    expect(first).toMatchObject({ baseline: true, totalLinks: 4 });
    const detail = (await getSourcePage(pageId))!;
    expect(detail.page.name).toBe("Seguro residencial");
    const byFile = Object.fromEntries(detail.links.map((l) => [l.url.split("/").pop(), l]));
    expect(byFile["cg-resid-essencial-ago-25.pdf"]).toMatchObject({ status: "disponivel", lineId, productName: "Essencial", linkDate: "2025-08-01", suggested: true });
    expect(byFile["cg-resid-essencial-mar-24.pdf"]).toMatchObject({ status: "disponivel", suggested: false });
    expect(byFile["cg-resid-facil-2019-01-10.pdf"]).toMatchObject({ status: "antigo" });
    expect(byFile["manual-do-cliente.pdf"]).toMatchObject({ status: "disponivel", lineId: null, suggested: false });
    expect(await sourcePageAlerts()).toEqual({ novos: 0, aguardando: 0 });
    expect(await getDb().select().from(documentVersions)).toHaveLength(0);
  });

  it("aprovar a lista: baixa só os marcados; nunca os com mais de 5 anos; ignorar tira da lista", async () => {
    const { admin, lineId } = await setup();
    const { pageId } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    const detail = (await getSourcePage(pageId))!;
    const byFile = Object.fromEntries(detail.links.map((l) => [l.url.split("/").pop(), l]));
    await expect(approveSourceLinks(pageId, [{ linkId: byFile["cg-resid-facil-2019-01-10.pdf"].id, lineId }], admin)).rejects.toThrow("mais de 5 anos");
    await approveSourceLinks(pageId, [{ linkId: byFile["cg-resid-essencial-ago-25.pdf"].id, lineId, productName: "Essencial" }], admin);
    await toggleIgnoreSourceLink(byFile["manual-do-cliente.pdf"].id, true, admin);
    expect(await downloadQueuedLinks()).toMatchObject({ downloaded: 1 });
    const [v] = await getDb().select().from(documentVersions);
    expect(v).toMatchObject({ approvalStatus: "aguardando_revisao", preApprovedBy: admin.id, validFrom: "2025-08-01" });
    expect(await sourcePageAlerts()).toEqual({ novos: 0, aguardando: 1 });
    const [ignored] = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.id, byFile["manual-do-cliente.pdf"].id));
    expect(ignored.status).toBe("ignorado");
  });

  it("endereço repetido ou interno recusado; funcionário não acessa nem aprova a lista", async () => {
    const { admin, lineId } = await setup();
    const { pageId } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    await expect(createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin)).rejects.toThrow("já está cadastrada");
    await expect(createSourcePage({ insurerName: "Seguradora Simulada", url: "http://192.168.0.10/condicoes" }, admin)).rejects.toThrow();
    const func = await createActiveUser(admin, { role: "funcionario" });
    await expect(checkSourcePageNow(pageId, { id: func.id, role: func.role })).rejects.toThrow("permissão");
    const [link] = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId));
    await expect(approveSourceLinks(pageId, [{ linkId: link.id, lineId }], { id: func.id, role: func.role })).rejects.toThrow("permissão");
  });

  it("nome da página a partir do endereço", () => {
    expect(pageNameFromUrl("https://www.portoseguro.com.br/condicoes-gerais/seguro-residencial")).toBe("Seguro residencial");
    expect(pageNameFromUrl("https://www.allianz.com.br/")).toBe("www.allianz.com.br");
  });
});
