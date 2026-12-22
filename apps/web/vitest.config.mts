import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts", "tests/unit/**/*.test.ts"],
    // Os testes de integração compartilham o banco de testes: rodam um arquivo por vez.
    fileParallelism: false,
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ?? "postgres://paluama:dev_local_only@localhost:5432/paluama_test",
      BETTER_AUTH_SECRET: "segredo-apenas-para-testes-automatizados-0123456789",
      APP_URL: "http://localhost:3000",
      // Segundo endereço de acesso (como o do Tailscale no servidor).
      TRUSTED_ORIGINS: "https://acesso-interno.example",
      STORAGE_DIR: path.join(os.tmpdir(), "paluama-testes-web-armazenamento"),
      MODEL_CACHE_DIR: process.env.MODEL_CACHE_DIR ?? path.resolve(import.meta.dirname, "../../.cache-modelos"),
      // Servidor "de seguradora" simulado nos testes de importação por URL (só vale com NODE_ENV=test).
      SAFE_FETCH_TEST_HOSTS: "127.0.0.1,localhost",
      // Nos testes nunca há chamada real à API de IA.
      ANTHROPIC_API_KEY: "",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
});
