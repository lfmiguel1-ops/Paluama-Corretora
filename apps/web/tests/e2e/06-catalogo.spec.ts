import path from "node:path";
import pg from "pg";
import { test } from "@playwright/test";
import { E2E_DATABASE_URL } from "./config";
import { ADMIN_EMAIL, ADMIN_PASSWORD_FINAL, emailsTo, expect, login, shot } from "./helpers";

/**
 * Catálogo automático: fontes (páginas das seguradoras), PDF anexado por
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

test("fonte sem ramo identificado: avisa, e ao escolher o ramo os PDFs vão para a fila", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByRole("link", { name: "Fontes" }).click();
  await expect(page.getByRole("cell", { name: /Seguradora Exemplo — Condições gerais empresarial/ })).toContainText("seguradora-exemplo.invalid");
  await page.goto(`/biblioteca/fontes/${pageId}`);
  await expect(page.getByText("Não consegui identificar o ramo desta página.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Cadastre um ramo novo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "PDFs (3)" })).toBeVisible();
  await expect(page.getByText("Aguardando o ramo")).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Com mais de 5 anos (1)" })).toBeVisible();
  await shot(page, "23-fonte-sem-ramo");

  await page.getByLabel("Ramo da fonte").selectOption({ label: "Empresarial" });
  await page.getByRole("button", { name: "Usar este ramo" }).click();
  // A tela se atualiza: o aviso de ramo some e o ramo escolhido aparece.
  await expect(page.getByText("Não consegui identificar o ramo desta página.")).toHaveCount(0);
  await expect(page.getByText("Ramo: Empresarial")).toBeVisible();
  // O worker tenta baixar logo em seguida (o site simulado não existe): basta não estar mais aguardando o ramo.
  await expect(page.getByText("Aguardando o ramo")).toHaveCount(0);
  await shot(page, "23-fonte");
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

test("funcionário anexa um PDF; o ramo pode ficar em branco", async ({ page }) => {
  await login(page, "bruno@paluama.com.br", "Bruno senha forte 77");
  await page.getByRole("link", { name: "Anexar PDF" }).click();
  await expect(page.getByRole("heading", { name: "Anexar PDF", level: 1 })).toBeVisible();
  await page.getByLabel("Seguradora", { exact: true }).fill("Seguradora Exemplo");
  await expect(page.getByLabel("Ramo", { exact: true })).toHaveValue(""); // identificado pelo nome do arquivo, se der
  await page.getByLabel("Ramo", { exact: true }).selectOption({ label: "Empresarial" });
  await page.getByLabel("Produto (se souber)").fill("Empresa Total");
  await page.getByLabel(/Arquivo PDF/).setInputFiles(path.join(fixtures, "ilegivel.pdf"));
  await shot(page, "24-anexar-pdf");
  await page.getByRole("button", { name: "Anexar" }).click();
  await expect(page.getByText(/passa a valer na consulta \(se o nome da seguradora aparecer no texto\)/)).toBeVisible();
  // Funcionário não entra na biblioteca.
  await page.goto("/biblioteca");
  await expect(page).toHaveURL(/\/acesso-negado/);
  await expect.poll(() => emailsTo(ADMIN_EMAIL).some((m) => m.subject.startsWith("PDF anexado"))).toBe(true);
});

test("consultas da equipe abrem para qualquer funcionário", async ({ page }) => {
  await login(page, "bruno@paluama.com.br", "Bruno senha forte 77");
  await page.getByRole("link", { name: "Consultas", exact: true }).click();
  await page.getByRole("link", { name: "Da equipe" }).click();
  await expect(page).toHaveURL(/\/consultas/);
  await expect(page.getByRole("heading", { name: "Consultas da equipe", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Ramo")).toBeVisible();
  await shot(page, "25-consultas-equipe");
});
