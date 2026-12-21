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

describe("lista de disponibilidade", () => {
  it("primeira leitura: classifica ramo, produto e data, sem baixar nada nem avisar", async () => {
    const r = await checkPage(pageId);
    expect(r).toMatchObject({ status: "ok", baseline: true, totalLinks: 5, available: [], changed: [] });
    expect(downloads).toEqual({});
    expect(mails).toHaveLength(0);
    const l = await links();
    expect(l["1752091-CG-Resid-Habitual-julho-24.pdf"]).toMatchObject({ status: "disponivel", lineId: residId, productName: "Habitual", linkDate: "2024-07-01" });
    expect(l["CG-Res-Veraneio-Premium-nov-26.pdf"]).toMatchObject({ status: "disponivel", lineId: veraneioId, productName: "Premium", linkDate: "2026-11-01" });
    // Mais de 5 anos: só listado, nunca baixado.
    expect(l["2019_cg_Resid_Habitual_10-01-2019.pdf"]).toMatchObject({ status: "antigo", linkDate: "2019-01-10" });
    // Sem pista de ramo nem data: "a classificar".
    expect(l["manual-do-cliente.pdf"]).toMatchObject({ status: "disponivel", lineId: null, linkDate: null });

    // Pré-marcados: só a versão mais recente de cada ramo + produto.
    const suggested = await suggestedLinkIds(pageId);
    expect([...suggested].sort()).toEqual([l["CG-Resid-Habitual-marco-26.pdf"].id, l["CG-Res-Veraneio-Premium-nov-26.pdf"].id].sort());
  });

  it("leituras seguintes: PDF novo entra na lista e só gestores/administradores recebem e-mail; nada é baixado", async () => {
    await checkPage(pageId);
    pageLinks.unshift({ href: "/cg/habitual/CG-Resid-Habitual-dezembro-26.pdf", text: "DOWNLOAD" });
    const r = await checkPage(pageId);
    expect(r.baseline).toBe(false);
    expect(r.available).toEqual([{ text: "DOWNLOAD", url: `${base}/cg/habitual/CG-Resid-Habitual-dezembro-26.pdf`, line: "Residencial", product: "Habitual", date: "2026-12-01" }]);
    expect(downloads).toEqual({});
    expect(mails.map((m) => m.to)).toEqual(["gestora@paluama.com.br"]);
    expect(mails[0].subject).toBe("Atualizações nas condições gerais — Porto Seguro");
    expect(mails[0].text).toContain("Residencial › Habitual (01/12/2026)");
    expect(mails[0].text).toContain("nada foi baixado");
    expect(mails[0].text).toContain(`https://sistema.paluama.com.br/biblioteca/fontes/${pageId}`);

    mails.length = 0;
    expect((await checkPage(pageId)).available).toEqual([]);
    expect(mails).toHaveLength(0);
  });

  it("ramo cadastrado depois: a próxima leitura completa a classificação, sem desfazer correções do coordenador", async () => {
    pageLinks.push({ href: "/cg/empresa/cg-empresarial-pme-2026-03-01.pdf", text: "DOWNLOAD" });
    await checkPage(pageId);
    expect((await links())["cg-empresarial-pme-2026-03-01.pdf"].lineId).toBeNull();
    const db = getDb();
    const [emp] = await db.insert(insuranceLines).values({ name: "Empresarial" }).returning();
    await db.update(sourcePageLinks).set({ productName: "Corrigido" }).where(eq(sourcePageLinks.url, `${base}/cg/habitual/CG-Resid-Habitual-marco-26.pdf`));
    await checkPage(pageId);
    const l = await links();
    expect(l["cg-empresarial-pme-2026-03-01.pdf"].lineId).toBe(emp.id);
    expect(l["CG-Resid-Habitual-marco-26.pdf"].productName).toBe("Corrigido");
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

describe("aprovação da lista e download", () => {
  it("recusa PDF com mais de 5 anos, sem ramo ou de outra página", async () => {
    await checkPage(pageId);
    const l = await links();
    await expect(approveLinks(pageId, [{ linkId: l["2019_cg_Resid_Habitual_10-01-2019.pdf"].id, lineId: residId }], gestorId)).rejects.toThrow(/mais de 5 anos/);
    await expect(approveLinks(pageId, [{ linkId: l["manual-do-cliente.pdf"].id, lineId: "" }], gestorId)).rejects.toThrow(/Escolha o ramo/);
    await expect(approveLinks(pageId, [], gestorId)).rejects.toBeInstanceOf(CatalogError);
    await expect(approveLinks(pageId, [{ linkId: "00000000-0000-4000-8000-000000000000", lineId: residId }], gestorId)).rejects.toThrow(/não pertence/);
    expect(downloads).toEqual({});
  });

  it("baixa só os aprovados, organiza em seguradora › ramo › produto e aprova sozinho se a leitura sair apta", async () => {
    await checkPage(pageId);
    const l = await links();
    const atual = l["CG-Resid-Habitual-marco-26.pdf"];
    const antigo = l["1752091-CG-Resid-Habitual-julho-24.pdf"];
    const veraneio = l["CG-Res-Veraneio-Premium-nov-26.pdf"];
    await approveLinks(pageId, [
      { linkId: atual.id, lineId: residId, productName: "Habitual" },
      { linkId: veraneio.id, lineId: veraneioId, productName: "  Premium  " },
    ], gestorId);
    expect((await links())["CG-Resid-Habitual-marco-26.pdf"]).toMatchObject({ status: "na_fila", approvedBy: gestorId });

    expect(await downloadQueuedLinks()).toEqual({ downloaded: 2, duplicates: 0, failures: 0 });
    expect(downloads).toEqual({ "/cg/habitual/CG-Resid-Habitual-marco-26.pdf": 1, "/cg/veraneio/CG-Res-Veraneio-Premium-nov-26.pdf": 1 });
    const db = getDb();
    const products = await db.select().from(insuranceProducts);
    expect(products.map((p) => p.name).sort()).toEqual(["Habitual", "Premium"]);
    const docs = await db.select().from(documents);
    expect(docs.map((d) => d.title).sort()).toEqual(["Condições gerais — Habitual", "Condições gerais — Premium"]);
    expect(await db.select().from(documentProducts)).toHaveLength(2);

    const after = await links();
    const vAtual = (await db.select().from(documentVersions).where(eq(documentVersions.id, after["CG-Resid-Habitual-marco-26.pdf"].versionId!)))[0];
    expect(vAtual).toMatchObject({ approvalStatus: "aguardando_revisao", validFrom: "2026-03-01", preApprovedBy: gestorId, sourceType: "url" });

    // Processou com leitura apta → aprovada em nome da gestora, vigente.
    await markProcessed(vAtual.id);
    expect(await finalizePreApproval(vAtual.id)).toBe("aprovada");
    const approved = (await db.select().from(documentVersions).where(eq(documentVersions.id, vAtual.id)))[0];
    expect(approved).toMatchObject({ approvalStatus: "aprovado", approvedBy: gestorId, validityStatus: "vigente" });
    expect((await db.select().from(documentApprovals).where(eq(documentApprovals.versionId, vAtual.id)))[0].comment).toContain("automaticamente");

    // Versão anterior (até 5 anos) escolhida à mão depois: entra como histórico, com fim no dia anterior à atual.
    await approveLinks(pageId, [{ linkId: antigo.id, lineId: residId, productName: "habitual" }], gestorId);
    await downloadQueuedLinks();
    const vAntigoId = (await links())["1752091-CG-Resid-Habitual-julho-24.pdf"].versionId!;
    const vAntigo0 = (await db.select().from(documentVersions).where(eq(documentVersions.id, vAntigoId)))[0];
    expect(vAntigo0.documentId).toBe(vAtual.documentId);
    await markProcessed(vAntigoId);
    expect(await finalizePreApproval(vAntigoId)).toBe("aprovada");
    const vAntigo = (await db.select().from(documentVersions).where(eq(documentVersions.id, vAntigoId)))[0];
    expect(vAntigo).toMatchObject({ approvalStatus: "aprovado", validityStatus: "historico", validFrom: "2024-07-01", validUntil: "2026-02-28" });
    expect((await db.select().from(documentVersions).where(eq(documentVersions.id, vAtual.id)))[0].validityStatus).toBe("vigente");

    // Não aprova duas vezes.
    expect(await finalizePreApproval(vAtual.id)).toBe("nada");
  });

  it("versão nova aprovada pela lista encerra a vigente anterior; leitura com ressalvas fica para revisão", async () => {
    await checkPage(pageId);
    const l = await links();
    await approveLinks(pageId, [{ linkId: l["1752091-CG-Resid-Habitual-julho-24.pdf"].id, lineId: residId, productName: "Habitual" }], gestorId);
    await downloadQueuedLinks();
    const v1 = (await links())["1752091-CG-Resid-Habitual-julho-24.pdf"].versionId!;
    await markProcessed(v1);
    await finalizePreApproval(v1);

    await approveLinks(pageId, [{ linkId: l["CG-Resid-Habitual-marco-26.pdf"].id, lineId: residId, productName: "Habitual" }], gestorId);
    await downloadQueuedLinks();
    const v2 = (await links())["CG-Resid-Habitual-marco-26.pdf"].versionId!;
    await markProcessed(v2, "apto_com_ressalvas");
    expect(await finalizePreApproval(v2)).toBe("revisao");
    const db = getDb();
    const pending = (await db.select().from(documentVersions).where(eq(documentVersions.id, v2)))[0];
    expect(pending.approvalStatus).toBe("aguardando_revisao");
    expect(pending.notes).toContain("ressalvas");

    await markProcessed(v2, "apto");
    expect(await finalizePreApproval(v2)).toBe("aprovada");
    const old = (await db.select().from(documentVersions).where(eq(documentVersions.id, v1)))[0];
    expect(old).toMatchObject({ validityStatus: "historico", validUntil: "2026-02-28" });
  });

  it("quem aprovou a lista perdeu a permissão: fica para revisão", async () => {
    await checkPage(pageId);
    const l = await links();
    await approveLinks(pageId, [{ linkId: l["CG-Res-Veraneio-Premium-nov-26.pdf"].id, lineId: veraneioId, productName: "Premium" }], funcId);
    await downloadQueuedLinks();
    const v = (await links())["CG-Res-Veraneio-Premium-nov-26.pdf"].versionId!;
    await markProcessed(v);
    expect(await finalizePreApproval(v)).toBe("revisao");
  });

  it("falha no download: o PDF fica com erro e pode ser aprovado de novo", async () => {
    pageLinks.push({ href: "/cg/habitual/CG-Resid-Habitual-agosto-26.pdf", text: "DOWNLOAD" });
    await checkPage(pageId);
    const link = (await links())["CG-Resid-Habitual-agosto-26.pdf"];
    await approveLinks(pageId, [{ linkId: link.id, lineId: residId, productName: "Habitual" }], gestorId);
    expect(await downloadQueuedLinks()).toMatchObject({ failures: 1 });
    expect((await links())["CG-Resid-Habitual-agosto-26.pdf"]).toMatchObject({ status: "erro" });
    files["/cg/habitual/CG-Resid-Habitual-agosto-26.pdf"] = { body: fixture("digital.pdf"), etag: null };
    await approveLinks(pageId, [{ linkId: link.id, lineId: residId, productName: "Habitual" }], gestorId);
    expect(await downloadQueuedLinks()).toMatchObject({ downloaded: 1 });
  });

  it("arquivo baixado que muda no mesmo endereço: pergunta 'mudou?' sem baixar; se mudou, nova versão para revisão", async () => {
    await checkPage(pageId);
    const l = await links();
    await approveLinks(pageId, [
      { linkId: l["CG-Resid-Habitual-marco-26.pdf"].id, lineId: residId, productName: "Habitual" },
      { linkId: l["CG-Res-Veraneio-Premium-nov-26.pdf"].id, lineId: veraneioId, productName: "Premium" },
    ], gestorId);
    await downloadQueuedLinks();
    mails.length = 0;

    const same = await checkPage(pageId);
    expect(same.changed).toEqual([]);
    expect(notModified["/cg/habitual/CG-Resid-Habitual-marco-26.pdf"]).toBe(1);
    // Sem ETag (veraneio): baixa e compara o conteúdo.
    expect(downloads["/cg/veraneio/CG-Res-Veraneio-Premium-nov-26.pdf"]).toBe(2);
    expect(mails).toHaveLength(0);

    files["/cg/habitual/CG-Resid-Habitual-marco-26.pdf"] = { body: fixture("digital.pdf"), etag: '"h26-b"' };
    const changed = await checkPage(pageId);
    expect(changed.changed).toHaveLength(1);
    const docId = (await links())["CG-Resid-Habitual-marco-26.pdf"].documentId!;
    const versions = await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, docId));
    expect(versions).toHaveLength(2);
    // A versão alterada não foi aprovada por ninguém na lista: nunca é aprovada sozinha.
    expect(versions.find((v) => v.id === changed.changed[0].versionId)?.preApprovedBy).toBeNull();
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
