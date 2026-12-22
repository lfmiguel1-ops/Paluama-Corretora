/**
 * Conexão SMTP compartilhada pelo site e pelo worker.
 *
 * Dois jeitos de entrar no servidor de e-mail:
 *  - usuário e senha (SMTP_USER + SMTP_PASSWORD), para servidores que ainda aceitam;
 *  - OAuth 2.0 do Microsoft 365 (SMTP_OAUTH_TENANT_ID + SMTP_OAUTH_CLIENT_ID + SMTP_OAUTH_CLIENT_SECRET):
 *    o sistema pede à Microsoft um "crachá" temporário (token de ~1 h) em nome do aplicativo registrado
 *    pelo TI e entra no SMTP com ele (XOAUTH2). A senha da caixa não é usada.
 */
import nodemailer, { type Transporter } from "nodemailer";

export interface SmtpConfig {
  host?: string;
  port?: number;
  secure?: boolean;
  requireTls?: boolean;
  user?: string;
  password?: string;
  oauthTenantId?: string;
  oauthClientId?: string;
  oauthClientSecret?: string;
}

/** Lê a configuração das variáveis de ambiente (mesmos nomes no site e no worker). */
export function smtpConfigFromEnv(source: NodeJS.ProcessEnv = process.env): SmtpConfig {
  const v = (k: string) => source[k]?.trim() || undefined;
  return {
    host: v("SMTP_HOST"),
    port: Number(v("SMTP_PORT") ?? 587),
    secure: v("SMTP_SECURE") === "true",
    requireTls: v("SMTP_REQUIRE_TLS") !== "false",
    user: v("SMTP_USER"),
    password: source.SMTP_PASSWORD || undefined,
    oauthTenantId: v("SMTP_OAUTH_TENANT_ID"),
    oauthClientId: v("SMTP_OAUTH_CLIENT_ID"),
    oauthClientSecret: source.SMTP_OAUTH_CLIENT_SECRET || undefined,
  };
}

export function usesOAuth(config: SmtpConfig): boolean {
  return Boolean(config.oauthClientId);
}

export class SmtpConfigError extends Error {}

/** Confere se a configuração está completa; devolve a mensagem do que falta (ou null). */
export function smtpConfigProblem(config: SmtpConfig): string | null {
  if (!config.host) return "SMTP_HOST não está configurado.";
  if (usesOAuth(config)) {
    const missing = [
      !config.oauthTenantId && "SMTP_OAUTH_TENANT_ID",
      !config.oauthClientSecret && "SMTP_OAUTH_CLIENT_SECRET",
      !config.user && "SMTP_USER (a caixa de e-mail que envia)",
    ].filter(Boolean);
    if (missing.length) return `OAuth 2.0 incompleto: falta ${missing.join(", ")}.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Token da Microsoft (fluxo "client credentials")
// ---------------------------------------------------------------------------

type TokenFetcher = (config: SmtpConfig) => Promise<{ accessToken: string; expiresInSeconds: number }>;

async function microsoftToken(config: SmtpConfig) {
  const url = `https://login.microsoftonline.com/${encodeURIComponent(config.oauthTenantId!)}/oauth2/v2.0/token`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.oauthClientId!,
      client_secret: config.oauthClientSecret!,
      scope: "https://outlook.office365.com/.default",
      grant_type: "client_credentials",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.access_token) {
    // Só o código e a primeira linha da descrição: nunca o segredo nem o token.
    const detail = (data.error_description ?? "").split(/\r?\n/)[0].slice(0, 200);
    throw new Error(`A Microsoft recusou o pedido de acesso (${data.error ?? response.status}). ${detail}`.trim());
  }
  return { accessToken: data.access_token, expiresInSeconds: Number(data.expires_in ?? 3600) };
}

let fetchToken: TokenFetcher = microsoftToken;
/** Só para testes: troca a chamada à Microsoft. */
export function setOAuthTokenFetcherForTests(fetcher: TokenFetcher | undefined) {
  fetchToken = fetcher ?? microsoftToken;
}

// ---------------------------------------------------------------------------
// Transporte
// ---------------------------------------------------------------------------

export function createSmtpTransport(config: SmtpConfig): Transporter {
  const problem = smtpConfigProblem(config);
  if (problem) throw new SmtpConfigError(problem);
  const base = {
    host: config.host,
    port: config.port ?? 587,
    secure: config.secure ?? false,
    // Sem isso, se o servidor não oferecer criptografia, o login e o conteúdo iriam abertos.
    requireTLS: !config.secure && config.requireTls !== false,
  };
  if (!usesOAuth(config)) {
    return nodemailer.createTransport({ ...base, auth: config.user ? { user: config.user, pass: config.password } : undefined });
  }
  return nodemailer.createTransport({
    ...base,
    auth: {
      type: "OAuth2",
      user: config.user!,
      // Chamado pelo nodemailer quando não há token ou o atual venceu/foi recusado (renew = true).
      provisionCallback: (_user, _renew, callback) => {
        fetchToken(config).then(
          // Renova 5 min antes de vencer.
          (t) => callback(null, t.accessToken, Date.now() + Math.max(60, t.expiresInSeconds - 300) * 1000),
          (error: Error) => callback(error, "", 0),
        );
      },
    },
  });
}
