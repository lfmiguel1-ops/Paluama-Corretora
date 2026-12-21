import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { E2E_DATABASE_URL } from "./config";

/** Zera o banco de testes e cria o primeiro administrador pelo script oficial. */
export default async function globalSetup() {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  await client.query(`TRUNCATE users, sessions, accounts, verifications, rate_limits,
    user_invitations, login_attempts, audit_logs, system_settings, insurers, insurance_lines,
    insurance_modalities, insurance_products, documents, document_products, document_versions,
    document_pages, document_chunks, document_processing_jobs, document_approvals, glossary_terms,
    conversations, messages, message_sources, answer_feedback, ai_usage_logs, shared_answers,
    email_delivery_logs, document_sources, source_pages, source_page_rules, source_page_links, answer_index RESTART IDENTITY CASCADE`);
  await client.end();

  const output = execFileSync(
    "npx",
    ["tsx", "--conditions=react-server", "--tsconfig", "tsconfig.json", "scripts/create-admin.mts",
      "--nome", "Ana Administradora", "--email", "ana.admin@paluama.com.br", "--departamento", "Diretoria"],
    { env: { ...process.env, ...e2eEnv() }, encoding: "utf8", cwd: path.resolve(import.meta.dirname, "../..") },
  );
  const url = output.match(/https?:\/\/\S+\/convite\?token=\S+/)?.[0];
  if (!url) throw new Error(`Link de convite não encontrado na saída:\n${output}`);
  mkdirSync(path.resolve(import.meta.dirname, ".mail"), { recursive: true });
  writeFileSync(path.resolve(import.meta.dirname, ".mail/admin-invite.txt"), url);
}

export function e2eEnv() {
  return {
    NODE_ENV: "production" as const,
    DATABASE_URL: E2E_DATABASE_URL,
    APP_URL: "http://localhost:3100",
    BETTER_AUTH_SECRET: "segredo-somente-para-testes-e2e-0123456789abcdef",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "2525",
    SMTP_SECURE: "false",
    // Servidor de e-mail falso dos testes, sem criptografia (em produção a criptografia é exigida).
    SMTP_REQUIRE_TLS: "false",
    STORAGE_DIR: path.join(os.tmpdir(), "paluama-e2e-armazenamento"),
    WORKER_HEALTH_PORT: "3101",
    // Os testes fazem muitos logins seguidos da mesma máquina.
    AUTH_SIGNIN_RATE_LIMIT: "200",
    MODEL_CACHE_DIR: path.resolve(import.meta.dirname, "../../../../.cache-modelos"),
    EMBEDDING_ALLOW_DOWNLOAD: "false",
    // Sem chave: a consulta mostra os trechos encontrados (nenhuma chamada real à IA nos testes).
    ANTHROPIC_API_KEY: "",
  };
}
