import http from "node:http";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { documentApprovals, documentProducts, documents, documentVersions, getDb, getPool, insuranceLines, insuranceProducts, insurers, sourcePageLinks, sourcePages, users } from "@paluama/db";
import { setMailSinkForTests, type CoreMail } from "../src/mailer";
import { approveLinks, CatalogError, checkPage, downloadQueuedLinks, finalizePreApproval, suggestedLinkIds, versionLabelFor } from "../src/page-watch";
import { stopBoss } from "../src/queue";
import { storageRoot } from "../src/storage";

/**
 * Site de seguradora SIMULADO (servidor local): nenhum PDF real é baixado nos testes.
 * Imita a página de condições gerais da Porto: cada atualização é um PDF com outro nome, e a página
 * mistura produtos e anos.
 */
const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", name));
const files: Record<string, { body: Buffer; etag: string | null }> = {};
let pageLinks: Array<{ href: string; text: string }> = [];
let pageStatus = 200;
const downloads: Record<string, number> = {};
const notModified: Record<string, number> = {};

let server: http.Server;
let base = "";
const mails: CoreMail[] = [];

beforeAll(async () => {
  process.env.SAFE_FETCH_TEST_HOSTS = "127.0.0.1";
  process.env.APP_URL = "https://sistema.paluama.com.br";
  await rm(storageRoot(), { recursive: true, force: true });
  server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/documentos") {
      if (pageStatus !== 200) return res.writeHead(pageStatus).end("erro");
      const items = pageLinks.map((l) => `<li><a href="${l.href}">${l.text}</a></li>`).join("");
      return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<h1>Documentos</h1><ul>${items}</ul>`);
    }
    const file = files[url];
    if (!file) return res.writeHead(404).end();
    if (file.etag && req.headers["if-none-match"] === file.etag) {
      notModified[url] = (notModified[url] ?? 0) + 1;
      return res.writeHead(304, { etag: file.etag }).end();
    }
    downloads[url] = (downloads[url] ?? 0) + 1;
    const headers: Record<string, string> = { "content-type": "application/pdf" };
    // Sem etag = site que não informa se o arquivo mudou (nem ETag nem Last-Modified).
    if (file.etag) Object.assign(headers, { etag: file.etag, "last-modified": "Tue, 10 Nov 2026 14:14:33 GMT" });
    return res.writeHead(200, headers).end(file.body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  setMailSinkForTests(undefined);
  await new Promise<void>((r) => server.close(() => r()));
  await stopBoss();
  await getPool().end();
});

let pageId = "";
let gestorId = "";
let funcId = "";
let residId = "";
let veraneioId = "";

beforeEach(async () => {
  const db = getDb();
  await db.execute(sql`TRUNCATE users, insurers, insurance_lines, insurance_products, documents, document_versions, source_pages,
    source_page_links, audit_logs RESTART IDENTITY CASCADE`);
  for (const k of [files, downloads, notModified]) for (const key of Object.keys(k)) delete k[key];
  pageStatus = 200;
  mails.length = 0;
  setMailSinkForTests((m) => {
    mails.push(m);
  });
  files["/cg/habitual/1752091-CG-Resid-Habitual-julho-24.pdf"] = { body: fixture("digital.pdf"), etag: '"h24"' };
  files["/cg/habitual/CG-Resid-Habitual-marco-26.pdf"] = { body: fixture("digitalizado.pdf"), etag: '"h26"' };
  files["/cg/veraneio/CG-Res-Veraneio-Premium-nov-26.pdf"] = { body: fixture("ilegivel.pdf"), etag: null };
  pageLinks = [
    { href: "/cg/habitual/1752091-CG-Resid-Habitual-julho-24.pdf", text: "DOWNLOAD" },
    { href: "/cg/habitual/CG-Resid-Habitual-marco-26.pdf", text: "DOWNLOAD" },
    { href: "/cg/habitual/2019_cg_Resid_Habitual_10-01-2019.pdf", text: "DOWNLOAD" },
    { href: "/cg/veraneio/CG-Res-Veraneio-Premium-nov-26.pdf", text: "DOWNLOAD" },
    { href: "/cg/outros/manual-do-cliente.pdf", text: "Manual do cliente" },
  ];
  const [gestor] = await db.insert(users).values({ name: "Gestora", email: "gestora@paluama.com.br", role: "gestor_documental", status: "ativo" }).returning();
  const [func] = await db.insert(users).values({ name: "Funcionário", email: "func@paluama.com.br", role: "funcionario", status: "ativo" }).returning();
  gestorId = gestor.id;
  funcId = func.id;
  const [insurer] = await db.insert(insurers).values({ name: "Porto Seguro" }).returning();
  residId = (await db.insert(insuranceLines).values({ name: "Residencial" }).returning())[0].id;
  veraneioId = (await db.insert(insuranceLines).values({ name: "Veraneio" }).returning())[0].id;
  const [page] = await db.insert(sourcePages).values({ insurerId: insurer.id, name: "Residencial", url: `${base}/documentos`, createdBy: gestor.id }).returning();
  pageId = page.id;
});

const links = async () => {
  const rows = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId));
  return Object.fromEntries(rows.map((r) => [r.url.split("/").pop()!, r]));
};

/** Simula o fim do processamento (o processamento real é testado em pipeline.test.ts). */
const markProcessed = (versionId: string, quality: "apto" | "apto_com_ressalvas" = "apto") =>
  getDb().update(documentVersions).set({ processingStatus: "processado", qualityStatus: quality }).where(eq(documentVersions.id, versionId));

const version = async (id: string) => (await getDb().select().from(documentVersions).where(eq(documentVersions.id, id)))[0];

describe("leitura da página e download automático", () => {
  it("primeira leitura: identifica o ramo da página, classifica e coloca na fila tudo com até 5 anos, sem avisar", async () => {
    const r = await checkPage(pageId);
    expect(r).toMatchObject({ status: "ok", baseline: true, totalLinks: 5, available: [], changed: [], queued: 4, lineId: residId });
    expect((await getDb().select().from(sourcePages).where(eq(sourcePages.id, pageId)))[0].lineId).toBe(residId);
    expect(downloads).toEqual({}); // o download é feito pelo worker (downloadQueuedLinks)
    expect(mails).toHaveLength(0);
    const l = await links();
    expect(l["1752091-CG-Resid-Habitual-julho-24.pdf"]).toMatchObject({ status: "na_fila", lineId: residId, productName: "Habitual", linkDate: "2024-07-01", approvedBy: gestorId });
    expect(l["CG-Res-Veraneio-Premium-nov-26.pdf"]).toMatchObject({ status: "na_fila", lineId: veraneioId, productName: "Premium", linkDate: "2026-11-01" });
    // Mais de 5 anos: só listado, nunca baixado.
    expect(l["2019_cg_Resid_Habitual_10-01-2019.pdf"]).toMatchObject({ status: "antigo", linkDate: "2019-01-10" });
    // Sem pista de ramo no nome: usa o ramo da página.
    expect(l["manual-do-cliente.pdf"]).toMatchObject({ status: "na_fila", lineId: residId });
  });

  it("ramo padrão ainda não cadastrado: é cadastrado sozinho, com o nome exato", async () => {
    const db = getDb();
    await db.delete(insuranceLines);
    const r = await checkPage(pageId);
    const lines = await db.select().from(insuranceLines);
    expect(lines.map((x) => x.name).sort()).toEqual(["Residencial", "Veraneio"]);
    expect(r.lineId).toBe(lines.find((x) => x.name === "Residencial")!.id);
  });

  it("ramo não identificado: nada é baixado até o coordenador escolher o ramo da página", async () => {
    pageLinks = [{ href: "/cg/x/regulamento-2026-03-01.pdf", text: "Regulamento" }];
    const r = await checkPage(pageId);
    expect(r).toMatchObject({ lineId: null, queued: 0 });
    expect((await links())["regulamento-2026-03-01.pdf"]).toMatchObject({ status: "disponivel", lineId: null });
    await getDb().update(sourcePages).set({ lineId: residId }).where(eq(sourcePages.id, pageId));
    expect((await checkPage(pageId)).queued).toBe(1);
  });

  it("trava de origem: PDF de outro site é ignorado e o site fica ligado à seguradora", async () => {
    const port = base.split(":").pop();
    pageLinks.push({ href: `http://localhost:${port}/cg/habitual/CG-Resid-Outra-marco-26.pdf`, text: "Outra seguradora" });
    const r = await checkPage(pageId);
    expect(r.foreign).toBe(1);
    expect(r.totalLinks).toBe(5);
    expect(Object.keys(await links())).not.toContain("CG-Resid-Outra-marco-26.pdf");
  });

  it("fonte com link direto de PDF: baixa o arquivo, e se ele mudar no mesmo endereço a versão nova passa a valer", async () => {
    const db = getDb();
    files["/cg/auto/Condicoes-Gerais-Auto_01.2025.pdf"] = { body: fixture("digital.pdf"), etag: '"a25"' };
    const [direct] = await db
      .insert(sourcePages)
      .values({ insurerId: (await db.select().from(insurers))[0].id, name: "Auto", url: `${base}/cg/auto/Condicoes-Gerais-Auto_01.2025.pdf`, createdBy: gestorId })
      .returning();
    const r = await checkPage(direct.id);
    expect(r).toMatchObject({ status: "ok", totalLinks: 1, queued: 1 });
    const auto = (await db.select().from(insuranceLines)).find((l) => l.name === "Automóvel");
    expect(r.lineId).toBe(auto?.id); // ramo padrão criado pelo endereço ("auto")
    const [link] = await db.select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, direct.id));
    expect(link).toMatchObject({ linkDate: "2025-01-01", lineId: auto?.id });
    expect(await downloadQueuedLinks()).toMatchObject({ downloaded: 1 });
    expect(downloads["/cg/auto/Condicoes-Gerais-Auto_01.2025.pdf"]).toBe(1);

    // Semana seguinte: o arquivo não mudou (pergunta sem baixar); depois muda no mesmo endereço.
    expect((await checkPage(direct.id)).changed).toEqual([]);
    expect(notModified["/cg/auto/Condicoes-Gerais-Auto_01.2025.pdf"]).toBe(1);
    files["/cg/auto/Condicoes-Gerais-Auto_01.2025.pdf"] = { body: Buffer.concat([fixture("digital.pdf"), Buffer.from("\n%nova")]), etag: '"a25b"' };
    expect((await checkPage(direct.id)).changed).toHaveLength(1);
  });

  it("leituras seguintes: PDF novo vai para a fila e a equipe recebe um e-mail informativo", async () => {
    await checkPage(pageId);
    pageLinks.unshift({ href: "/cg/habitual/CG-Resid-Habitual-dezembro-26.pdf", text: "DOWNLOAD" });
    const r = await checkPage(pageId);
    expect(r.baseline).toBe(false);
    expect(r.queued).toBe(1);
    expect(r.available).toEqual([{ text: "DOWNLOAD", url: `${base}/cg/habitual/CG-Resid-Habitual-dezembro-26.pdf`, line: "Residencial", product: "Habitual", date: "2026-12-01" }]);
    expect(mails.map((m) => m.to)).toEqual(["gestora@paluama.com.br"]);
    expect(mails[0].subject).toBe("Atualizações nas condições gerais — Porto Seguro");
    expect(mails[0].text).toContain("Residencial › Habitual (01/12/2026)");
    expect(mails[0].text).toContain("automaticamente");
    expect(mails[0].text).toContain(`https://sistema.paluama.com.br/biblioteca/fontes/${pageId}`);

    mails.length = 0;
    expect((await checkPage(pageId)).available).toEqual([]);
    expect(mails).toHaveLength(0);
  });

  it("se a primeira leitura falhar, a seguinte ainda é a referência (sem e-mail de PDFs novos)", async () => {
    pageStatus = 500;
    const failed = await checkPage(pageId);
    expect(failed.status).toBe("erro");
    expect(failed.error).toContain("código 500");
    pageStatus = 200;
    expect(await checkPage(pageId)).toMatchObject({ status: "ok", baseline: true, available: [] });
    expect(mails).toHaveLength(0);
    pageLinks = [];
    expect((await checkPage(pageId)).error).toContain("Nenhum PDF encontrado");
  });
});

describe("baixado e lido = vale na consulta", () => {
  it("organiza em seguradora › ramo › produto; o mais recente fica vigente e o anterior, histórico", async () => {
    await checkPage(pageId);
    expect(await downloadQueuedLinks()).toEqual({ downloaded: 3, duplicates: 0, failures: 1 }); // manual-do-cliente não existe no site
    const db = getDb();
    // O produto só é cadastrado depois que o PDF chega (o que falhou não deixa cadastro vazio).
    expect((await db.select().from(insuranceProducts)).map((p) => p.name).sort()).toEqual(["Habitual", "Premium"]);
    const l = await links();
    const vNovo = l["CG-Resid-Habitual-marco-26.pdf"].versionId!;
    const vVelho = l["1752091-CG-Resid-Habitual-julho-24.pdf"].versionId!;
    expect((await version(vNovo)).documentId).toBe((await version(vVelho)).documentId);

    await markProcessed(vVelho);
    expect(await finalizePreApproval(vVelho)).toBe("aprovada");
    await markProcessed(vNovo);
    expect(await finalizePreApproval(vNovo)).toBe("aprovada");
    expect(await version(vNovo)).toMatchObject({ approvalStatus: "aprovado", approvedBy: gestorId, validityStatus: "vigente", validFrom: "2026-03-01" });
    expect(await version(vVelho)).toMatchObject({ approvalStatus: "aprovado", validityStatus: "historico", validUntil: "2026-02-28" });
    expect((await db.select().from(documentApprovals).where(eq(documentApprovals.versionId, vNovo)))[0].comment).toContain("automaticamente");
    // Não aprova duas vezes.
    expect(await finalizePreApproval(vNovo)).toBe("nada");
  });

  it("leitura com ressalvas entra com aviso; falha crítica não entra", async () => {
    await checkPage(pageId);
    await downloadQueuedLinks();
    const l = await links();
    const v1 = l["CG-Resid-Habitual-marco-26.pdf"].versionId!;
    await markProcessed(v1, "apto_com_ressalvas");
    expect(await finalizePreApproval(v1)).toBe("aprovada");
    expect((await version(v1)).notes).toContain("ressalvas");
    const v2 = l["CG-Res-Veraneio-Premium-nov-26.pdf"].versionId!;
    await getDb().update(documentVersions).set({ processingStatus: "processado", qualityStatus: "falha_critica" }).where(eq(documentVersions.id, v2));
    expect(await finalizePreApproval(v2)).toBe("nada");
    expect((await version(v2)).approvalStatus).toBe("aguardando_revisao");
  });

  it("PDF anexado só entra se o texto mencionar a seguradora", async () => {
    await checkPage(pageId);
    await downloadQueuedLinks();
    const l = await links();
    const db = getDb();
    const ok = l["CG-Resid-Habitual-marco-26.pdf"].versionId!;
    const bad = l["CG-Res-Veraneio-Premium-nov-26.pdf"].versionId!;
    for (const [id, text] of [[ok, "Condições gerais Porto Seguro Companhia de Seguros Gerais"], [bad, "Condições gerais Allianz Seguros S.A."]] as const) {
      await db.update(documentVersions).set({ sourceType: "upload", preApprovedBy: null, uploadedBy: funcId }).where(eq(documentVersions.id, id));
      await db.execute(sql`INSERT INTO document_pages (version_id, page_number, text, extraction_method) VALUES (${id}, 1, ${text}, 'texto_digital')`);
      await markProcessed(id);
    }
    expect(await finalizePreApproval(ok)).toBe("aprovada");
    expect(await finalizePreApproval(bad)).toBe("recusada");
    expect(await version(bad)).toMatchObject({ approvalStatus: "rejeitado" });
    expect((await version(bad)).notes).toContain("Porto Seguro");
  });

  it("falha no download: o PDF fica com erro e pode ser colocado na fila de novo", async () => {
    await checkPage(pageId);
    expect(await downloadQueuedLinks()).toMatchObject({ failures: 1 });
    const link = (await links())["manual-do-cliente.pdf"];
    expect(link).toMatchObject({ status: "erro" });
    // A leitura seguinte não tenta de novo sozinha (evita repetir erro toda semana).
    expect((await checkPage(pageId)).queued).toBe(0);
    files["/cg/outros/manual-do-cliente.pdf"] = { body: Buffer.concat([fixture("digital.pdf"), Buffer.from("\n%outro")]), etag: null };
    await approveLinks(pageId, [{ linkId: link.id, lineId: residId }], gestorId);
    expect(await downloadQueuedLinks()).toMatchObject({ downloaded: 1 });
  });

  it("recolocar na fila: recusa PDF com mais de 5 anos, sem ramo ou de outra página", async () => {
    pageLinks = [{ href: "/cg/habitual/2019_cg_Resid_Habitual_10-01-2019.pdf", text: "DOWNLOAD" }, { href: "/cg/x/regulamento.pdf", text: "x" }];
    await checkPage(pageId);
    const l = await links();
    await getDb().update(sourcePageLinks).set({ status: "ignorado", lineId: null }).where(eq(sourcePageLinks.id, l["regulamento.pdf"].id));
    await expect(approveLinks(pageId, [{ linkId: l["2019_cg_Resid_Habitual_10-01-2019.pdf"].id, lineId: residId }], gestorId)).rejects.toThrow(/mais de 5 anos/);
    await expect(approveLinks(pageId, [{ linkId: l["regulamento.pdf"].id, lineId: "" }], gestorId)).rejects.toThrow(/Escolha o ramo/);
    await expect(approveLinks(pageId, [], gestorId)).rejects.toBeInstanceOf(CatalogError);
    await expect(approveLinks(pageId, [{ linkId: "00000000-0000-4000-8000-000000000000", lineId: residId }], gestorId)).rejects.toThrow(/não pertence/);
  });

  it("arquivo baixado que muda no mesmo endereço: pergunta 'mudou?' sem baixar; se mudou, a versão nova passa a valer", async () => {
    await checkPage(pageId);
    await downloadQueuedLinks();
    mails.length = 0;

    const same = await checkPage(pageId);
    expect(same.changed).toEqual([]);
    expect(notModified["/cg/habitual/CG-Resid-Habitual-marco-26.pdf"]).toBe(1);
    // Sem ETag (veraneio): baixa e compara o conteúdo.
    expect(downloads["/cg/veraneio/CG-Res-Veraneio-Premium-nov-26.pdf"]).toBe(2);
    expect(mails).toHaveLength(0);

    files["/cg/habitual/CG-Resid-Habitual-marco-26.pdf"] = { body: Buffer.concat([fixture("digitalizado.pdf"), Buffer.from("\n%alterado")]), etag: '"h26-b"' };
    const changed = await checkPage(pageId);
    expect(changed.changed).toHaveLength(1);
    const v = await version(changed.changed[0].versionId);
    expect(v.preApprovedBy).toBe(gestorId);
    expect(v.validFrom).toBe(new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }));
    expect(mails[0].text).toContain("Arquivos alterados no mesmo endereço");
  });
});

describe("nomes", () => {
  it("nome da versão: texto do link sem o tamanho; se o texto for genérico, o nome do arquivo", () => {
    expect(versionLabelFor("Condições Gerais Segurado Auto - 11/2025 2 MB", "https://x/a.pdf")).toBe("Condições Gerais Segurado Auto - 11/2025");
    expect(versionLabelFor("DOWNLOAD", "https://www.portoseguro.com.br/x/cg-resid-essencial-nov-26.pdf")).toBe("cg-resid-essencial-nov-26");
    expect(versionLabelFor("", "https://x/Condi%C3%A7%C3%B5es%20Gerais_Auto.pdf")).toBe("Condições Gerais Auto");
  });
});
