import { test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD_FINAL, expect, login, shot } from "./helpers";

/**
 * Consulta: usa o documento aprovado no teste da biblioteca. Sem chave da IA configurada nos testes,
 * a tela mostra os trechos encontrados pela busca híbrida, com as fontes clicáveis.
 */
test("consulta encontra trechos aprovados e mostra fontes com página", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  await expect(page.getByLabel("Ramo", { exact: true })).toHaveValue(/.+/);
  await expect(page.getByLabel("Ramo", { exact: true }).locator("option:checked")).toContainText("Empresarial");
  await page.getByLabel("Pergunta").fill("Quais são os riscos excluídos?");
  await shot(page, "14-consulta");
  await page.getByRole("button", { name: "Pesquisar" }).click();

  await expect(page.getByText("A integração com a IA ainda não foi configurada")).toBeVisible({ timeout: 60_000 });
  const fontes = page.locator("li[id^=fonte-]");
  await expect(fontes.first()).toBeVisible();
  await expect(page.getByText("CLÁUSULA 5 – RISCOS EXCLUÍDOS").first()).toBeVisible();
  const pdf = fontes.first().getByRole("link", { name: /Abrir PDF na página/ });
  const href = await pdf.getAttribute("href");
  expect(href).toMatch(/\/api\/documentos\/versoes\/.+\/arquivo#page=\d+/);
  await shot(page, "15-consulta-resultado");

  // Ramo sem documentos aprovados aparece desabilitado; pergunta vazia é barrada.
  await page.getByLabel("Pergunta").fill("");
  await page.getByRole("button", { name: "Pesquisar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Escreva a pergunta" })).toBeVisible();
});

test("chamada de outro site à consulta é recusada", async ({ page }) => {
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD_FINAL);
  const res = await page.request.post("/api/consultas", {
    headers: { origin: "https://site-malicioso.example", "content-type": "application/json" },
    data: { question: "teste de origem", lineId: "00000000-0000-0000-0000-000000000000" },
  });
  expect(res.status()).toBe(403);
});
