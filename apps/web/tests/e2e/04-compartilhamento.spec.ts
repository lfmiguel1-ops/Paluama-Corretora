import { test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD_FINAL, emailsTo, expect, login, shot } from "./helpers";

/** Compartilhamento: copiar, e-mail com confirmação, link interno (outro funcionário), histórico. */
test.describe.configure({ mode: "serial" });

const EMPLOYEE = { email: "bruno@paluama.com.br", password: "Bruno senha forte 77" };
let shareUrl = "";

test("copia, envia por e-mail com confirmação e cria link interno", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByLabel("Pergunta").fill("Quais são os riscos excluídos no seguro empresarial?");
  await page.getByRole("button", { name: "Pesquisar" }).click();
  await expect(page.getByRole("button", { name: "Copiar resposta" })).toBeVisible({ timeout: 60_000 });

  await page.getByRole("button", { name: "Copiar resposta" }).click();
  await expect(page.getByText("Resposta copiada com as fontes")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Pergunta: Quais são os riscos excluídos no seguro empresarial?");
  expect(copied).toMatch(/\[T1\] Seguradora Exemplo/);
  expect(copied).toContain("Conteúdo gerado por IA");

  await page.getByRole("button", { name: "Enviar por e-mail" }).click();
  await page.getByLabel("Destinatários").fill("cliente@empresa-exemplo.com.br");
  await page.getByRole("button", { name: "Revisar envio" }).click();
  await expect(page.getByText("Confirmar o envio desta resposta para")).toBeVisible();
  await shot(page, "16-confirmar-email");
  await page.getByRole("button", { name: "Confirmar envio" }).click();
  await expect(page.getByText("E-mail enviado para cliente@empresa-exemplo.com.br.")).toBeVisible();
  // O e-mail chegou ao servidor de teste com pergunta, fontes e aviso de IA.
  await expect.poll(() => emailsTo("cliente@empresa-exemplo.com.br").length, { timeout: 10_000 }).toBe(1);
  const mail = emailsTo("cliente@empresa-exemplo.com.br")[0];
  expect(mail.subject).toContain("Consulta: Quais são os riscos excluídos");
  expect(mail.text).toMatch(/Fontes:\n- \[T1\] Seguradora Exemplo/);
  expect(mail.text).toContain("Enviado por Ana Administradora");

  await page.getByRole("button", { name: "Compartilhar link interno" }).click();
  const code = page.locator("code").filter({ hasText: "/compartilhado/" });
  await expect(code).toBeVisible();
  shareUrl = (await code.textContent())!.trim();
  await shot(page, "17-acoes-resposta");
});

test("colega logado abre o link; sem login, vai para a tela de entrada", async ({ page, browser }) => {
  const anonymous = await browser.newContext({ baseURL: "http://localhost:3100" });
  const anonPage = await anonymous.newPage();
  await anonPage.goto(shareUrl);
  await expect(anonPage).toHaveURL(/\/entrar/);

  await login(page, EMPLOYEE.email, EMPLOYEE.password);
  await page.goto(shareUrl);
  await expect(page.getByText(/Compartilhada por Ana Administradora/)).toBeVisible();
  await expect(page.getByText("Fontes consultadas")).toBeVisible();
  await shot(page, "18-resposta-compartilhada");
});

test("histórico pessoal e desativação do link", async ({ page, browser }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await page.getByRole("link", { name: "Consultas", exact: true }).click();
  await page.getByRole("link", { name: "Quais são os riscos excluídos no seguro empresarial?" }).click();
  await expect(page.getByRole("button", { name: "Imprimir / salvar em PDF" })).toBeVisible();
  await shot(page, "19-historico-detalhe");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Compartilhar link interno" }).click();
  await page.getByRole("button", { name: "Desativar link" }).click();
  await expect(page.getByText("Link desativado.")).toBeVisible();

  const colleague = await browser.newContext({ baseURL: "http://localhost:3100" });
  const p2 = await colleague.newPage();
  await login(p2, EMPLOYEE.email, EMPLOYEE.password);
  const res = await p2.goto(shareUrl);
  expect(res?.status()).toBe(404);

  // O histórico é pessoal: o colega não vê as consultas da administradora.
  await p2.goto("/historico");
  await expect(p2.getByText("Você ainda não fez consultas.")).toBeVisible();
});
