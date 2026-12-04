import http from "node:http";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { documents, documentVersions, getDb, getPool, insuranceLines, insurers, sourcePageLinks, sourcePageRules, sourcePages, users } from "@paluama/db";
import { setMailSinkForTests, type CoreMail } from "../src/mailer";
import { checkPage, importLink, matchesFilter, versionLabelFor } from "../src/page-watch";
import { stopBoss } from "../src/queue";
import { storageRoot } from "../src/storage";

/**
 * Site de seguradora SIMULADO (servidor local): nenhum PDF real é baixado nos testes.
 * Imita o comportamento observado na Porto e na Allianz: cada atualização é um PDF com outro nome.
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
let documentId = "";

beforeEach(async () => {
  const db = getDb();
  await db.execute(sql`TRUNCATE users, insurers, insurance_lines, documents, document_versions, source_pages, source_page_rules,
    source_page_links, audit_logs RESTART IDENTITY CASCADE`);
  for (const k of [files, downloads, notModified]) for (const key of Object.keys(k)) delete k[key];
  pageStatus = 200;
  mails.length = 0;
  setMailSinkForTests((m) => {
    mails.push(m);
  });
  files["/cg/Auto_Setembro26.pdf"] = { body: fixture("digital.pdf"), etag: '"v-set"' };
  files["/cg/Auto_Outubro26.pdf"] = { body: fixture("digitalizado.pdf"), etag: '"v-out"' };
  pageLinks = [
    { href: "/cg/Auto_Setembro26.pdf", text: "Condições Gerais Auto - 09/2026 2 MB" },
    { href: "/guias/beneficios.pdf", text: "Guia de Benefícios" },
  ];
  const [gestor] = await db.insert(users).values({ name: "Gestora", email: "gestora@paluama.com.br", role: "gestor_documental", status: "ativo" }).returning();
  await db.insert(users).values({ name: "Funcionário", email: "func@paluama.com.br", role: "funcionario", status: "ativo" });
  const [insurer] = await db.insert(insurers).values({ name: "Seguradora Simulada" }).returning();
  const [line] = await db.insert(insuranceLines).values({ name: "Auto" }).returning();
  const [doc] = await db.insert(documents).values({ insurerId: insurer.id, lineId: line.id, documentType: "condicoes_gerais", title: "CG Auto" }).returning();
  documentId = doc.id;
  const [page] = await db.insert(sourcePages).values({ insurerId: insurer.id, name: "Documentos", url: `${base}/documentos`, createdBy: gestor.id }).returning();
  pageId = page.id;
  await db.insert(sourcePageRules).values({ pageId, documentId, linkFilter: "Condições Gerais Auto" });
});

const linksByStatus = async () => {
  const rows = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.pageId, pageId));
  return Object.fromEntries(rows.map((r) => [r.linkText, r.status]));
};

describe("acompanhamento das páginas das seguradoras", () => {
  it("primeira leitura: guarda a lista como referência e não baixa nada", async () => {
    const r = await checkPage(pageId);
    expect(r).toMatchObject({ status: "ok", baseline: true, totalLinks: 2, imported: [], unmatched: [] });
    expect(await linksByStatus()).toEqual({ "Condições Gerais Auto - 09/2026 2 MB": "conhecido", "Guia de Benefícios": "conhecido" });
    expect(downloads).toEqual({});
    expect(await getDb().select().from(documentVersions)).toHaveLength(0);
    expect(mails).toHaveLength(0);
  });

  it("PDF novo que bate com a regra vira versão aguardando revisão; o resto fica para o gestor; equipe avisada", async () => {
    await checkPage(pageId);
    pageLinks.unshift({ href: "/cg/Auto_Outubro26.pdf", text: "Condições Gerais Auto - 10/2026" }, { href: "/formularios/reembolso.pdf", text: "Formulário de Reembolso" });
    const r = await checkPage(pageId);
    expect(r.baseline).toBe(false);
    expect(r.imported).toHaveLength(1);
    expect(r.unmatched).toEqual([{ text: "Formulário de Reembolso", url: `${base}/formularios/reembolso.pdf` }]);
    // Baixou só o PDF novo da regra, uma vez.
    expect(downloads).toEqual({ "/cg/Auto_Outubro26.pdf": 1 });

    const [v] = await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, documentId));
    expect(v).toMatchObject({ versionLabel: "Condições Gerais Auto - 10/2026", approvalStatus: "aguardando_revisao", sourceType: "url", sourceUrl: `${base}/cg/Auto_Outubro26.pdf` });
    expect(await linksByStatus()).toMatchObject({ "Condições Gerais Auto - 10/2026": "importado", "Formulário de Reembolso": "novo" });

    // Só gestores e administradores recebem o aviso.
    expect(mails.map((m) => m.to)).toEqual(["gestora@paluama.com.br"]);
    expect(mails[0].subject).toBe("Atualizações nas condições gerais — Seguradora Simulada");
    expect(mails[0].text).toContain("CG Auto: Condições Gerais Auto - 10/2026");
    expect(mails[0].text).toContain("ainda NÃO estão nas respostas");
    expect(mails[0].text).toContain("Formulário de Reembolso");
    expect(mails[0].text).toContain(`https://sistema.paluama.com.br/biblioteca/fontes/${pageId}`);
  });

  it("nas leituras seguintes pergunta 'mudou?' sem baixar; se o arquivo mudar no mesmo endereço, cria nova versão", async () => {
    await checkPage(pageId);
    pageLinks.unshift({ href: "/cg/Auto_Outubro26.pdf", text: "Condições Gerais Auto - 10/2026" });
    await checkPage(pageId);
    mails.length = 0;

    const again = await checkPage(pageId);
    expect(again).toMatchObject({ imported: [], unmatched: [], changed: 0 });
    expect(notModified["/cg/Auto_Outubro26.pdf"]).toBe(1);
    expect(downloads["/cg/Auto_Outubro26.pdf"]).toBe(1);
    expect(mails).toHaveLength(0);

    files["/cg/Auto_Outubro26.pdf"] = { body: fixture("digital.pdf"), etag: '"v-out-2"' };
    const changed = await checkPage(pageId);
    expect(changed.changed).toBe(1);
    expect(await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, documentId))).toHaveLength(2);
  });

  it("se a primeira leitura falhar, a seguinte ainda é a referência (não baixa os PDFs antigos como novos)", async () => {
    pageStatus = 500;
    expect((await checkPage(pageId)).status).toBe("erro");
    pageStatus = 200;
    const r = await checkPage(pageId);
    expect(r).toMatchObject({ status: "ok", baseline: true, imported: [] });
    expect(downloads).toEqual({});
    expect(await getDb().select().from(documentVersions)).toHaveLength(0);
    expect(mails).toHaveLength(0);
  });

  it("site que não informa se o arquivo mudou: baixa e compara o conteúdo; só cria versão se mudou", async () => {
    files["/cg/Auto_Outubro26.pdf"] = { body: fixture("digitalizado.pdf"), etag: null };
    await checkPage(pageId);
    pageLinks.unshift({ href: "/cg/Auto_Outubro26.pdf", text: "Condições Gerais Auto - 10/2026" });
    await checkPage(pageId);
    expect(downloads["/cg/Auto_Outubro26.pdf"]).toBe(1);

    const same = await checkPage(pageId);
    expect(same.changed).toBe(0);
    expect(downloads["/cg/Auto_Outubro26.pdf"]).toBe(2);
    expect(await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, documentId))).toHaveLength(1);

    files["/cg/Auto_Outubro26.pdf"] = { body: fixture("digital.pdf"), etag: null };
    const changed = await checkPage(pageId);
    expect(changed.changed).toBe(1);
    expect(await getDb().select().from(documentVersions).where(eq(documentVersions.documentId, documentId))).toHaveLength(2);
  });

  it("o gestor pode importar um PDF antigo da página (ex.: para o sinistro) sem duplicar arquivos", async () => {
    await checkPage(pageId);
    const [old] = await getDb().select().from(sourcePageLinks).where(eq(sourcePageLinks.linkText, "Condições Gerais Auto - 09/2026 2 MB"));
    const first = await importLink(old.id, documentId, null);
    expect(first.duplicate).toBe(false);
    const [v] = await getDb().select().from(documentVersions).where(eq(documentVersions.id, first.versionId));
    expect(v.versionLabel).toBe("Condições Gerais Auto - 09/2026");
    const again = await importLink(old.id, documentId, null);
    expect(again).toEqual({ versionId: first.versionId, duplicate: true });
  });

  it("página fora do ar ou sem PDFs: registra o erro, sem quebrar", async () => {
    pageStatus = 500;
    const r = await checkPage(pageId);
    expect(r).toMatchObject({ status: "erro" });
    expect(r.error).toContain("código 500");
    const page = await getDb().query.sourcePages.findFirst({ where: eq(sourcePages.id, pageId) });
    expect(page).toMatchObject({ lastStatus: "erro" });
    pageStatus = 200;
    pageLinks = [];
    expect((await checkPage(pageId)).error).toContain("Nenhum PDF encontrado");
  });
});

describe("regras e nomes", () => {
  it("filtro sem acentos, pelo texto do link ou pelo nome do arquivo", () => {
    expect(matchesFilter("condicoes gerais auto", "Condições Gerais Segurado Auto - 04/2026", "https://x/a.pdf")).toBe(true);
    expect(matchesFilter("essencial", "DOWNLOAD", "https://www.portoseguro.com.br/x/cg-resid-essencial-nov-26.pdf")).toBe(true);
    expect(matchesFilter("essencial", "DOWNLOAD", "https://www.portoseguro.com.br/x/cg-resid-facil-nov-26.pdf")).toBe(false);
    expect(matchesFilter("Condições Gerais Auto", "Guia de Benefícios Allianz Auto", "https://x/guia.pdf")).toBe(false);
    expect(matchesFilter("   ", "qualquer", "https://x/a.pdf")).toBe(false);
  });

  it("nome da versão: texto do link sem o tamanho; se o texto for genérico, o nome do arquivo", () => {
    expect(versionLabelFor("Condições Gerais Segurado Auto - 11/2025 2 MB", "https://x/a.pdf")).toBe("Condições Gerais Segurado Auto - 11/2025");
    expect(versionLabelFor("DOWNLOAD", "https://www.portoseguro.com.br/x/cg-resid-essencial-nov-26.pdf")).toBe("cg-resid-essencial-nov-26");
    expect(versionLabelFor("", "https://x/Condi%C3%A7%C3%B5es%20Gerais_Auto.pdf")).toBe("Condições Gerais Auto");
  });
});
