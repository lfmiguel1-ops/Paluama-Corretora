import path from "node:path";
import pg from "pg";
import { test } from "@playwright/test";
import { E2E_DATABASE_URL } from "./config";
import { ADMIN_EMAIL, ADMIN_PASSWORD_FINAL, emailsTo, expect, login, shot } from "./helpers";

/**
 * Catálogo automático: lista de disponibilidade das páginas das seguradoras, PDF anexado por
 * funcionário e consultas da equipe. A página da seguradora é simulada direto no banco (os testes no
 * navegador rodam como produção, que não acessa endereços locais). Nenhum PDF real é baixado.
 */
test.describe.configure({ mode: "serial" });

const fixtures = path.resolve(import.meta.dirname, "../../../../packages/core/tests/fixtures");
let pageId = "";

test.beforeAll(async () => {
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  const { rows: [ins] } = await db.query("select id from insurers where name = 'Seguradora Exemplo'");
  const { rows: [line] } = await db.query("select id from insurance_lines where name = 'Empresarial'");
  const { rows: [page] } = await db.query(
    "insert into source_pages (insurer_id, name, url) values ($1, 'Condições gerais empresarial', 'https://seguradora-exemplo.invalid/condicoes') returning id",
    [ins.id],
  );
  pageId = page.id;
  const base = "https://seguradora-exemplo.invalid/cg";
  const links: Array<[string, string, string | null, string | null, string | null]> = [
    [`${base}/cg-empresarial-total-marco-26.pdf`, "disponivel", line.id, "Total", "2026-03-01"],
    [`${base}/cg-empresarial-total-julho-24.pdf`, "disponivel", line.id, "Total", "2024-07-01"],
    [`${base}/manual-do-corretor.pdf`, "disponivel", null, null, null],
    [`${base}/cg-empresarial-total-2019.pdf`, "antigo", line.id, "Total", "2019-01-01"],
  ];
  for (const [url, status, lineId, product, date] of links) {
    await db.query(
      "insert into source_page_links (page_id, url, link_text, status, line_id, product_name, link_date) values ($1, $2, 'DOWNLOAD', $3, $4, $5, $6)",
      [pageId, url, status, lineId, product, date],
    );
  }
  await db.end();
});

test("lista de disponibilidade: versão atual pré-marcada, antigos só listados, tirar da lista e aprovar", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.goto(`/biblioteca/fontes/${pageId}`);
  await expect(page.getByRole("heading", { name: "Disponíveis para baixar (3)" })).toBeVisible();
  await expect(page.getByLabel("Marcar cg-empresarial-total-marco-26.pdf")).toBeChecked();
  await expect(page.getByLabel("Marcar cg-empresarial-total-julho-24.pdf")).not.toBeChecked();
  await expect(page.getByLabel("Marcar manual-do-corretor.pdf")).not.toBeChecked();
  await expect(page.getByText("1 PDF(s) sem ramo identificado")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Com mais de 5 anos (1)" })).toBeVisible();
  await shot(page, "23-lista-disponibilidade");

  // Tira o manual da lista (sem baixar).
  await page.getByLabel("Marcar cg-empresarial-total-marco-26.pdf").uncheck();
  await page.getByLabel("Marcar manual-do-corretor.pdf").check();
  await page.getByRole("button", { name: "Tirar marcados da lista" }).click();
  await expect(page.getByText("1 PDF(s) tirado(s) da lista.")).toBeVisible();
  await expect(page.getByText("Tirados da lista (1)")).toBeVisible();

  // Aprova a versão atual (vem marcada de novo após a atualização da tela).
  await page.reload();
  await expect(page.getByLabel("Marcar cg-empresarial-total-marco-26.pdf")).toBeChecked();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Aprovar e baixar os marcados" }).click();
  await expect(page.getByText("1 PDF(s) na fila de download.")).toBeVisible();
});

test("ramo guarda as palavras que o identificam no nome dos PDFs", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.goto("/biblioteca/catalogo?aba=ramos");
  await page.getByRole("link", { name: "Ramos e modalidades" }).click();
  await page.getByLabel("Nome do ramo").last().fill("Residencial");
  await page.getByLabel("Palavras que identificam o ramo no nome dos PDFs").last().fill("resid, residencia");
  await page.getByRole("button", { name: "Cadastrar ramo" }).click();
  await expect(page.getByText("Ramo cadastrado.")).toBeVisible();
  await expect(page.getByText("Palavras-chave: resid, residencia")).toBeVisible();
});

test("funcionário anexa um PDF, que fica aguardando o coordenador", async ({ page }) => {
  await login(page, "bruno@paluama.com.br", "Bruno senha forte 77");
  await page.getByRole("link", { name: "Anexar PDF" }).click();
  await expect(page.getByRole("heading", { name: "Anexar PDF", level: 1 })).toBeVisible();
  await page.getByLabel("Seguradora", { exact: true }).selectOption({ label: "Seguradora Exemplo" });
  await page.getByLabel("Ramo", { exact: true }).selectOption({ label: "Empresarial" });
  await page.getByLabel("Produto (se souber)").fill("Empresa Total");
  await page.getByLabel(/Arquivo PDF/).setInputFiles(path.join(fixtures, "ilegivel.pdf"));
  await shot(page, "24-anexar-pdf");
  await page.getByRole("button", { name: "Enviar para o coordenador" }).click();
  await expect(page.getByText(/só passa a valer nas respostas depois que o coordenador aprovar/)).toBeVisible();
  // Funcionário não entra na biblioteca.
  await page.goto("/biblioteca");
  await expect(page).toHaveURL(/\/acesso-negado/);
  await expect.poll(() => emailsTo(ADMIN_EMAIL).some((m) => m.subject.startsWith("PDF anexado para revisão"))).toBe(true);
});

test("consultas da equipe abrem para qualquer funcionário", async ({ page }) => {
  await login(page, "bruno@paluama.com.br", "Bruno senha forte 77");
  await page.getByRole("link", { name: "Consultas da equipe" }).click();
  await expect(page).toHaveURL(/\/consultas/);
  await expect(page.getByRole("heading", { name: "Consultas da equipe", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Ramo")).toBeVisible();
  await shot(page, "25-consultas-equipe");
});
