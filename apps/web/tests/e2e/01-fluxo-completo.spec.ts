import { test, type Browser } from "@playwright/test";
import { adminInvitationUrl, expect, login, setPassword, shot, waitForEmailLink } from "./helpers";

/**
 * Fluxo completo da Etapa 2, como uma pessoa usaria no navegador:
 * primeiro administrador → cadastro de funcionário → convite por e-mail →
 * permissões por perfil → suspensão imediata → troca de senha → auditoria.
 */
test.describe.configure({ mode: "serial" });

const ADMIN = { email: "ana.admin@paluama.com.br", password: "Paluama segura 2026" };
const EMPLOYEE = { name: "Bruno Funcionário", email: "bruno@paluama.com.br", password: "Bruno senha forte 77" };

async function newPage(browser: Browser) {
  const context = await browser.newContext({ baseURL: "http://localhost:3100", locale: "pt-BR" });
  return context.newPage();
}

test("tela de login e proteção das páginas internas", async ({ page }) => {
  await page.goto("/admin/usuarios");
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
  await shot(page, "01-login");
});

test("administrador ativa o acesso pelo convite e entra", async ({ page }) => {
  await page.goto(adminInvitationUrl());
  await expect(page.getByRole("heading", { name: /Bem-vindo\(a\), Ana/ })).toBeVisible();
  await shot(page, "02-convite");

  await setPassword(page, "fraca");
  await page.getByRole("button", { name: "Definir senha e ativar acesso" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("12 caracteres");

  await setPassword(page, ADMIN.password);
  await page.getByRole("button", { name: "Definir senha e ativar acesso" }).click();
  await expect(page).toHaveURL(/aviso=convite/);
  await expect(page.getByText("Senha definida com sucesso")).toBeVisible();

  // O mesmo link não funciona uma segunda vez.
  await page.goto(adminInvitationUrl());
  await expect(page.getByRole("heading", { name: "Convite indisponível" })).toBeVisible();

  await login(page, ADMIN.email, "senha errada qualquer 1");
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("E-mail ou senha incorretos");

  await login(page, ADMIN.email, ADMIN.password);
  await expect(page.getByRole("heading", { name: "Olá, Ana" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Usuários" })).toBeVisible();
  await shot(page, "03-inicio-admin");
});

test("administrador cadastra funcionário, que recebe convite e entra com perfil restrito", async ({ page, browser }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await page.getByRole("link", { name: "Usuários" }).click();
  await page.getByRole("link", { name: "Novo usuário" }).click();
  await page.getByLabel("Nome completo").fill(EMPLOYEE.name);
  await page.getByLabel("E-mail corporativo").fill(EMPLOYEE.email);
  await page.getByLabel("Departamento ou unidade").fill("Comercial");
  await page.getByLabel("Perfil de acesso").selectOption("funcionario");
  await shot(page, "04-novo-usuario");
  await page.getByRole("button", { name: "Cadastrar e enviar convite" }).click();
  await expect(page.getByText("Usuário cadastrado e convite enviado por e-mail.")).toBeVisible();
  await expect(page.getByText("Convite pendente")).toBeVisible();
  await shot(page, "05-gerenciar-usuario");

  const link = await waitForEmailLink(EMPLOYEE.email, "/convite");
  const employee = await newPage(browser);
  await employee.goto(link);
  await setPassword(employee, EMPLOYEE.password);
  await employee.getByRole("button", { name: "Definir senha e ativar acesso" }).click();
  await login(employee, EMPLOYEE.email, EMPLOYEE.password);
  await expect(employee.getByRole("heading", { name: "Olá, Bruno" })).toBeVisible();

  // Funcionário não vê o menu de administração e é barrado no servidor.
  await expect(employee.getByRole("link", { name: "Usuários" })).toHaveCount(0);
  await employee.goto("/admin/usuarios");
  await expect(employee.getByRole("heading", { name: "Acesso negado" })).toBeVisible();

  await page.goto("/admin/usuarios");
  await expect(page.getByRole("row", { name: /Bruno Funcionário/ })).toContainText("Ativo");
  await shot(page, "06-lista-usuarios");
});

test("suspender o funcionário derruba o acesso dele na hora", async ({ page, browser }) => {
  const employee = await newPage(browser);
  await login(employee, EMPLOYEE.email, EMPLOYEE.password);
  await expect(employee.getByRole("heading", { name: "Olá, Bruno" })).toBeVisible();

  await login(page, ADMIN.email, ADMIN.password);
  await page.goto("/admin/usuarios");
  await page.getByRole("row", { name: /Bruno Funcionário/ }).getByRole("link", { name: "Gerenciar" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Suspender" }).click();
  await expect(page.getByText("Usuário suspenso. As sessões abertas foram encerradas.")).toBeVisible();

  await employee.reload();
  await expect(employee).toHaveURL(/\/entrar/);
  await login(employee, EMPLOYEE.email, EMPLOYEE.password);
  await expect(employee.getByRole("alert").filter({ hasText: /\S/ })).toContainText("Acesso não autorizado");

  await page.getByRole("button", { name: "Reativar acesso" }).click();
  await expect(page.getByText("Acesso reativado.")).toBeVisible();
});

test("troca de senha e auditoria", async ({ page }) => {
  const newPassword = "Paluama nova senha 2027";
  await login(page, ADMIN.email, ADMIN.password);
  await page.getByRole("link", { name: /Ana Administradora/ }).click();
  await page.getByLabel("Senha atual").fill(ADMIN.password);
  await setPassword(page, newPassword);
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByText("Senha alterada.")).toBeVisible();
  await shot(page, "07-minha-conta");

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByText("Você saiu da plataforma.")).toBeVisible();
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("E-mail ou senha incorretos");
  await login(page, ADMIN.email, newPassword);
  await expect(page.getByRole("heading", { name: "Olá, Ana" })).toBeVisible();

  // A auditoria mostra o que aconteceu ao longo do fluxo.
  await page.getByRole("link", { name: "Configurações" }).click();
  await page.getByRole("link", { name: "Auditoria" }).click();
  const table = page.getByRole("table");
  for (const text of [
    "Ativou o acesso (convite)",
    "Cadastrou usuário",
    "Suspendeu usuário",
    "Login recusado (usuário suspenso ou inativo)",
    "Reativou usuário",
    "Trocou a senha",
    "Saiu da plataforma",
    "Tentativa de login com senha incorreta",
  ]) {
    await expect(table.getByText(text).first()).toBeVisible();
  }
  await shot(page, "09-auditoria");
});

test("layout no celular", async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: "http://localhost:3100",
    viewport: { width: 390, height: 844 },
    locale: "pt-BR",
  });
  const page = await context.newPage();
  await page.goto("/entrar");
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  await shot(page, "08-login-celular");
});
