import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentVersions, getDb, insuranceLines, insurers, sourcePageLinks, sourcePages } from "@paluama/db";
import { downloadQueuedLinks } from "@paluama/core/page-watch";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import {
  approveSourceLinks,
  checkSourcePageNow,
  createSourcePage,
  getSourcePage,
  pageNameFromUrl,
  setSourcePageLine,
  sourcePageAlerts,
} from "@/lib/server/library/source-pages";
import { createActiveUser, seedAdmin } from "../helpers";
import { fixturesDir } from "../library-fixtures";

/** Site de seguradora simulado: nenhum PDF real é baixado. */
let links: Array<{ href: string; text: string }> = [];
let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url?.startsWith("/condicoes/")) {
      return res.writeHead(200, { "content-type": "text/html" }).end(links.map((l) => `<a href="${l.href}">${l.text}</a>`).join(" "));
    }
    if (req.url?.endsWith(".pdf")) {
      const file = req.url.includes("essencial") ? "digitalizado.pdf" : "digital.pdf";
      // Cada endereço devolve um arquivo diferente (o mesmo PDF + um comentário com o nome).
      const body = Buffer.concat([readFileSync(path.join(fixturesDir, file)), Buffer.from(`\n%${req.url}`)]);
      return res.writeHead(200, { "content-type": "application/pdf", etag: `"${req.url}"` }).end(body);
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

const local = () => base.replace("127.0.0.1", "localhost");

describe("fontes (tela do coordenador)", () => {
  it("ramo identificado sozinho: ramo padrão é cadastrado na hora, com o nome exato", async () => {
    const admin = await seedAdmin();
    links = [{ href: "/cg/cg-resid-essencial-ago-25.pdf", text: "DOWNLOAD" }];
    const { pageId, first } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    const [line] = await getDb().select().from(insuranceLines);
    expect(line.name).toBe("Residencial");
    expect(first).toMatchObject({ lineId: line.id, queued: 1 });
    expect((await getSourcePage(pageId))!.links[0]).toMatchObject({ status: "na_fila", lineId: line.id, productName: "Essencial" });
  });

  it("ramo não identificado: avisa e só baixa depois de escolher o ramo", async () => {
    const { admin, lineId } = await setup();
    links = [{ href: "/cg/regulamento-geral-2026-01-01.pdf", text: "Regulamento" }];
    const { pageId, first } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/x` }, admin);
    expect(first).toMatchObject({ lineId: null, queued: 0 });
    expect(await sourcePageAlerts()).toEqual({ semRamo: 1 });
    const r = await setSourcePageLine(pageId, lineId, admin);
    expect(r).toMatchObject({ queued: 1, check: { lineId } });
    expect(await sourcePageAlerts()).toEqual({ semRamo: 0 });
  });

  it("seguradora informada só pelo nome: nova é cadastrada na hora; nome parecido reaproveita a existente", async () => {
    const { admin, insurerId } = await setup();
    const a = await createSourcePage({ insurerName: "  seguradora   SIMULADA ", url: `${base}/condicoes/seguro-residencial` }, admin);
    const b = await createSourcePage({ insurerName: "Seguradora Nova Ltda", url: `${local()}/condicoes/outra` }, admin);
    const pages = await getDb().select().from(sourcePages);
    expect(pages.find((p) => p.id === a.pageId)?.insurerId).toBe(insurerId);
    const nova = await getDb().select().from(insurers).where(eq(insurers.name, "Seguradora Nova Ltda"));
    expect(nova).toHaveLength(1);
    expect(nova[0].legalName).toBeNull();
    expect(nova[0].domains).toEqual(["localhost"]);
    expect(pages.find((p) => p.id === b.pageId)?.insurerId).toBe(nova[0].id);
    await expect(createSourcePage({ insurerName: " ", url: `${base}/condicoes/terceira` }, admin)).rejects.toThrow("Informe o nome da seguradora");
  });

  it("trava de origem: o site de uma seguradora não pode ser fonte de outra", async () => {
    const { admin } = await setup();
    await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    await expect(createSourcePage({ insurerName: "Outra Seguradora", url: `${base}/condicoes/outra` }, admin)).rejects.toThrow(
      /já está ligado à seguradora "Seguradora Simulada"/,
    );
    expect(await getDb().select().from(insurers).where(eq(insurers.name, "Outra Seguradora"))).toHaveLength(0);
    // A mesma seguradora pode ter outra página no mesmo site.
    await expect(createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/outra` }, admin)).resolves.toBeTruthy();
  });

  it("cadastro só com seguradora e endereço: baixa tudo com até 5 anos; nunca os mais antigos", async () => {
    const { admin, lineId } = await setup();
    const { pageId, first } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    expect(first).toMatchObject({ baseline: true, totalLinks: 4, queued: 3, lineId });
    const detail = (await getSourcePage(pageId))!;
    expect(detail.page.name).toBe("Seguro residencial");
    const byFile = Object.fromEntries(detail.links.map((l) => [l.url.split("/").pop(), l]));
    expect(byFile["cg-resid-essencial-ago-25.pdf"]).toMatchObject({ status: "na_fila", lineId, productName: "Essencial", linkDate: "2025-08-01" });
    expect(byFile["cg-resid-facil-2019-01-10.pdf"]).toMatchObject({ status: "antigo" });
    expect(byFile["manual-do-cliente.pdf"]).toMatchObject({ status: "na_fila", lineId });
    expect(await downloadQueuedLinks()).toMatchObject({ downloaded: 3, duplicates: 0 });
    const versions = await getDb().select().from(documentVersions);
    expect(versions.find((v) => v.validFrom === "2025-08-01")).toMatchObject({ approvalStatus: "aguardando_revisao", preApprovedBy: admin.id });
    await expect(approveSourceLinks(pageId, [{ linkId: byFile["cg-resid-facil-2019-01-10.pdf"].id, lineId }], admin)).rejects.toThrow("mais de 5 anos");
  });

  it("endereço repetido ou interno recusado; funcionário não acessa as fontes", async () => {
    const { admin, lineId } = await setup();
    const { pageId } = await createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin);
    await expect(createSourcePage({ insurerName: "Seguradora Simulada", url: `${base}/condicoes/seguro-residencial` }, admin)).rejects.toThrow("já está cadastrada");
    await expect(createSourcePage({ insurerName: "Seguradora Simulada", url: "http://192.168.0.10/condicoes" }, admin)).rejects.toThrow();
    const func = await createActiveUser(admin, { role: "funcionario" });
    await expect(checkSourcePageNow(pageId, { id: func.id, role: func.role })).rejects.toThrow("permissão");
    await expect(setSourcePageLine(pageId, lineId, { id: func.id, role: func.role })).rejects.toThrow("permissão");
    const [link] = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId));
    await expect(approveSourceLinks(pageId, [{ linkId: link.id, lineId }], { id: func.id, role: func.role })).rejects.toThrow("permissão");
  });

  it("nome da página a partir do endereço", () => {
    expect(pageNameFromUrl("https://www.portoseguro.com.br/condicoes-gerais/seguro-residencial")).toBe("Seguro residencial");
    expect(pageNameFromUrl("https://www.allianz.com.br/")).toBe("www.allianz.com.br");
  });
});
