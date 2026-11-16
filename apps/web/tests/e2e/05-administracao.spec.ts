import { test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD_FINAL, emailsTo, expect, login, shot } from "./helpers";

/** Administração: configurações (IA, retenção, e-mail de teste) e relatórios. */
test.describe.configure({ mode: "serial" });

test("administrador ajusta parâmetros da IA, prazos de guarda e testa o e-mail", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByRole("link", { name: "Configurações" }).click();
  await expect(page.getByRole("heading", { name: "Configurações", level: 1 })).toBeVisible();

  await page.getByLabel("Consultas por funcionário por dia").fill("45");
  await page.getByRole("button", { name: "Salvar parâmetros da IA" }).click();
  await expect(page.getByText("Parâmetros da IA salvos.")).toBeVisible();

  // Prazo abaixo do mínimo é recusado com mensagem clara.
  await page.getByLabel("Auditoria (dias)").fill("100");
  await page.getByRole("button", { name: "Salvar prazos de guarda" }).click();
  await expect(page.getByText("Auditoria: mínimo 365.")).toBeVisible();
  await page.getByLabel("Auditoria (dias)").fill("730");
  await page.getByRole("button", { name: "Salvar prazos de guarda" }).click();
  await expect(page.getByText("Prazos de guarda salvos.")).toBeVisible();

  await page.getByRole("button", { name: "Enviar e-mail de teste para mim" }).click();
  await expect(page.getByText(`E-mail de teste enviado para ${ADMIN_EMAIL}`)).toBeVisible();
  await expect.poll(() => emailsTo(ADMIN_EMAIL).filter((m) => m.subject.startsWith("Teste de e-mail")).length, { timeout: 10_000 }).toBe(1);

  await page.reload();
  await expect(page.getByLabel("Consultas por funcionário por dia")).toHaveValue("45");
  await shot(page, "19-configuracoes");
});

test("relatórios mostram biblioteca, consultas e custo, com filtro de período", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByRole("link", { name: "Relatórios" }).click();
  await expect(page.getByRole("heading", { name: "Relatórios", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Biblioteca" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Por seguradora" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Seguradora Exemplo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Consumo e custo da IA" })).toBeVisible();

  await page.getByRole("link", { name: "7 dias" }).click();
  await expect(page).toHaveURL(/periodo=7/);
  await expect(page.getByRole("link", { name: "7 dias" })).toHaveAttribute("aria-current", "page");
  await shot(page, "20-relatorios");
});

test("funcionário não vê Configurações nem Relatórios", async ({ page }) => {
  await login(page, "bruno@paluama.com.br", "Bruno senha forte 77");
  await expect(page.getByRole("link", { name: "Configurações" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Relatórios" })).toHaveCount(0);
  await page.goto("/admin/configuracoes");
  await expect(page).toHaveURL(/\/acesso-negado/);
  await page.goto("/admin/relatorios");
  await expect(page).toHaveURL(/\/acesso-negado/);
});

test("gestor acessa as páginas das seguradoras; endereço interno é recusado", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByRole("link", { name: "Páginas das seguradoras" }).click();
  await expect(page.getByRole("heading", { name: "Páginas das seguradoras", level: 1 })).toBeVisible();
  await page.getByLabel("Seguradora", { exact: true }).selectOption({ label: "Seguradora Exemplo" });
  await page.getByLabel("Nome da página").fill("Condições gerais — teste");
  await page.getByLabel("Endereço da página no site da seguradora").fill("http://192.168.0.10/condicoes");
  await page.getByRole("button", { name: "Cadastrar e fazer a primeira leitura" }).click();
  await expect(page.getByText("Endereços internos ou reservados não são permitidos.")).toBeVisible();
  await shot(page, "22-paginas-seguradoras");
});
