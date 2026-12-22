import path from "node:path";
import { test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD_FINAL, expect, login, shot } from "./helpers";

/**
 * Biblioteca: catálogo → envio de PDF → processamento pelo worker → entra sozinho na consulta →
 * conferência lado a lado → ajuste de vigência → recusa de duplicado.
 */
test.describe.configure({ mode: "serial" });

const fixtures = path.resolve(import.meta.dirname, "../../../../packages/core/tests/fixtures");

test("cadastra o catálogo", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByRole("link", { name: "Configurações" }).click();
  await page.getByRole("link", { name: "Ramos e seguradoras" }).click();
  await page.getByLabel("Nome da seguradora").last().fill("Seguradora Exemplo");
  await page.getByLabel("Código SUSEP").last().fill("99999");
  await page.getByRole("button", { name: "Cadastrar seguradora" }).click();
  await expect(page.getByText("Seguradora cadastrada.")).toBeVisible();

  await page.getByRole("link", { name: "Ramos e modalidades" }).click();
  await page.getByLabel("Nome do ramo").last().fill("Empresarial");
  await page.getByRole("button", { name: "Cadastrar ramo" }).click();
  await expect(page.getByText("Ramo cadastrado.")).toBeVisible();

  await page.getByRole("link", { name: "Produtos" }).click();
  await page.getByLabel("Seguradora").last().selectOption({ label: "Seguradora Exemplo" });
  await page.getByLabel("Ramo").last().selectOption({ label: "Empresarial" });
  await page.getByLabel("Nome do produto").last().fill("Empresa Total");
  await page.getByRole("button", { name: "Cadastrar produto" }).click();
  await expect(page.getByText("Produto cadastrado.")).toBeVisible();
  await shot(page, "10-catalogo");
});

test("envia um PDF, o worker processa e ele entra sozinho na consulta", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.goto("/biblioteca/enviar");
  await expect(page.getByText("Antes de enviar")).toBeVisible();
  await page.getByLabel("Seguradora").selectOption({ label: "Seguradora Exemplo" });
  await page.getByLabel("Ramo").selectOption({ label: "Empresarial" });
  await page.getByLabel("Nome do documento").fill("Condições Gerais – Empresa Total");
  await page.getByLabel("Empresa Total").check();
  await page.getByLabel("Versão", { exact: true }).fill("1.0");
  await page.getByLabel("Arquivo PDF").setInputFiles(path.join(fixtures, "digital.pdf"));
  await shot(page, "11-enviar-documento");
  await page.getByRole("button", { name: "Enviar para processamento" }).click();

  await expect(page).toHaveURL(/\/biblioteca\/versoes\/.+aviso=enviado/);
  // O worker processa em segundo plano; a tela se atualiza sozinha.
  await expect(page.getByRole("heading", { name: "Relatório de qualidade" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Apto com ressalvas")).toBeVisible();
  await expect(page.getByText("Texto digital")).toBeVisible();

  // Página 3 tem tabela: aparece como página para conferir.
  await page.getByRole("navigation", { name: "Páginas" }).getByRole("link", { name: "3" }).click();
  await expect(page.getByText("Possível tabela: conferir colunas e valores")).toBeVisible();
  await expect(page.getByText("(impressa: 5)")).toBeVisible();
  await expect(page.locator("pre")).toContainText("TABELA DE FRANQUIAS");
  await shot(page, "12-revisao-lado-a-lado");

  // Lido e com o nome da seguradora no texto: já está na consulta (sem aprovação manual).
  await expect(page.getByText(/Na consulta desde .*Vigência: — a —/)).toBeVisible({ timeout: 30_000 });
  await page.getByText("Ajustar vigência").click();
  await page.getByLabel("Início", { exact: true }).fill("2025-01-01");
  await page.getByRole("button", { name: "Atualizar vigência" }).click();
  await expect(page.getByText(/Na consulta desde .*Vigência: 01\/01\/2025 a —/)).toBeVisible();
  await expect(page.getByText("Vigente", { exact: true }).first()).toBeVisible();

  // O PDF original só é entregue a quem está logado.
  const pdfLink = await page.locator("iframe").getAttribute("src");
  const response = await page.request.get(pdfLink!.split("#")[0]);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
});

test("arquivo duplicado é recusado e PDF sem login não abre", async ({ page, browser }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.goto("/biblioteca/enviar");
  await page.getByLabel("Seguradora").selectOption({ label: "Seguradora Exemplo" });
  await page.getByLabel("Ramo").selectOption({ label: "Empresarial" });
  await page.getByLabel("Nome do documento").fill("Cópia");
  await page.getByLabel("Versão", { exact: true }).fill("9");
  await page.getByLabel("Arquivo PDF").setInputFiles(path.join(fixtures, "digital.pdf"));
  await page.getByRole("button", { name: "Enviar para processamento" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("já está na biblioteca");

  await page.goto("/biblioteca");
  await expect(page.getByRole("row", { name: /Condições Gerais – Empresa Total/ })).toContainText("Na consulta");
  await shot(page, "13-biblioteca");
  const versionHref = await page.getByRole("row", { name: /Condições Gerais – Empresa Total/ }).getByRole("link", { name: "1.0" }).getAttribute("href");
  const versionId = versionHref!.split("/").pop();

  const anonymous = await browser.newContext({ baseURL: "http://localhost:3100" });
  const res = await anonymous.request.get(`/api/documentos/versoes/${versionId}/arquivo`);
  expect(res.status()).toBe(401);
});
