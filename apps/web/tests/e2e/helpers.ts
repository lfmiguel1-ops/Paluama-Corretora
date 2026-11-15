import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

const mailFile = path.resolve(import.meta.dirname, ".mail/messages.json");

export function adminInvitationUrl(): string {
  return readFileSync(path.resolve(import.meta.dirname, ".mail/admin-invite.txt"), "utf8").trim();
}

/** E-mails recebidos pelo servidor SMTP de teste para um destinatário. */
export function emailsTo(to: string): Array<{ to: string; subject: string; text: string }> {
  const messages = JSON.parse(readFileSync(mailFile, "utf8")) as Array<{ to: string; subject: string; text: string }>;
  return messages.filter((m) => m.to.includes(to));
}

/** Espera chegar um e-mail para o destinatário e devolve o primeiro link encontrado. */
export async function waitForEmailLink(to: string, contains: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const messages = JSON.parse(readFileSync(mailFile, "utf8")) as Array<{ to: string; text: string }>;
    const mail = messages.filter((m) => m.to.includes(to)).at(-1);
    const link = mail?.text.match(new RegExp(`https?://\\S*${contains}\\S*`))?.[0];
    if (link) return link;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Nenhum e-mail com link "${contains}" para ${to}`);
}

export async function setPassword(page: Page, password: string) {
  await page.getByLabel("Nova senha", { exact: true }).fill(password);
  await page.getByLabel("Confirme a nova senha").fill(password);
}

export async function login(page: Page, email: string, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("E-mail corporativo").fill(email);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  // Espera o resultado: saiu da tela de login (sucesso ou 2FA) ou apareceu uma mensagem de erro.
  await Promise.race([
    page.waitForURL((url) => url.pathname !== "/entrar"),
    page.getByRole("alert").filter({ hasText: /\S/ }).waitFor(),
  ]);
}

export async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.resolve(import.meta.dirname, "screenshots", `${name}.png`), fullPage: true });
}

export { expect };

/** Credenciais da administradora criada nos testes (a senha é trocada no teste de "troca de senha"). */
export const ADMIN_EMAIL = "ana.admin@paluama.com.br";
export const ADMIN_PASSWORD_FINAL = "Paluama nova senha 2027";
