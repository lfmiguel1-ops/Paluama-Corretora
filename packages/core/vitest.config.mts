import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ?? "postgres://paluama:dev_local_only@localhost:5432/paluama_test",
      STORAGE_DIR: path.join(os.tmpdir(), "paluama-testes-armazenamento"),
    },
  },
});
