import { defineConfig, devices } from "@playwright/test";
import { e2eEnv } from "./tests/e2e/global-setup";

/**
 * Testes de ponta a ponta no navegador. Usam a versão de produção (next build)
 * contra um banco separado (paluama_e2e) e um servidor de e-mail falso.
 * Rode antes: npm run build
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  globalSetup: "./tests/e2e/global-setup.ts",
  outputDir: "tests/e2e/.results",
  use: {
    baseURL: "http://localhost:3100",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    trace: "off",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : undefined,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: "node tests/e2e/mail-sink.mjs", port: 2525, reuseExistingServer: false },
    {
      // O worker processa os PDFs enviados durante os testes.
      command: "npx tsx ../worker/src/index.ts",
      url: "http://127.0.0.1:3101/saude",
      reuseExistingServer: false,
      env: e2eEnv(),
      timeout: 60_000,
    },
    {
      command: "npx next start -p 3100",
      url: "http://localhost:3100/entrar",
      reuseExistingServer: false,
      env: e2eEnv(),
      timeout: 60_000,
    },
  ],
});
