import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SMTPServer } from "smtp-server";
import type { AddressInfo } from "node:net";
import {
  createSmtpTransport,
  setOAuthTokenFetcherForTests,
  smtpConfigFromEnv,
  smtpConfigProblem,
  SmtpConfigError,
  type SmtpConfig,
} from "@paluama/core/smtp";

/** Servidor de e-mail falso que, como o Microsoft 365, só aceita login OAuth 2.0 (XOAUTH2). */
const logins: Array<{ user: string; token: string }> = [];
const received: string[] = [];
let validToken = "token-1";
const server = new SMTPServer({
  authMethods: ["XOAUTH2"],
  disabledCommands: ["STARTTLS"],
  logger: false,
  onAuth(auth, _session, callback) {
    if (auth.method !== "XOAUTH2") return callback(new Error("Só OAuth 2.0"));
    logins.push({ user: auth.username ?? "", token: auth.accessToken ?? "" });
    if (auth.accessToken !== validToken) return callback(null, { data: { status: "401", schemes: "bearer" } });
    callback(null, { user: auth.username });
  },
  onData(stream, _session, callback) {
    let data = "";
    stream.on("data", (c) => (data += c));
    stream.on("end", () => {
      received.push(data);
      callback();
    });
  },
});
let port = 0;

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.server.address() as AddressInfo).port;
});
afterAll(async () => {
  setOAuthTokenFetcherForTests(undefined);
  await new Promise<void>((r) => server.close(() => r()));
});

const oauth = (): SmtpConfig => ({
  host: "127.0.0.1",
  port,
  secure: false,
  requireTls: false, // o servidor falso não tem certificado
  user: "sistema@paluama.com.br",
  oauthTenantId: "tenant-x",
  oauthClientId: "app-y",
  oauthClientSecret: "segredo-z",
});

describe("SMTP com OAuth 2.0 (Microsoft 365)", () => {
  it("lê as variáveis do .env; OAuth só vale com tudo preenchido", () => {
    const c = smtpConfigFromEnv({ SMTP_HOST: "smtp.office365.com", SMTP_USER: "sistema@paluama.com.br", SMTP_OAUTH_CLIENT_ID: "app" } as unknown as NodeJS.ProcessEnv);
    expect(c).toMatchObject({ host: "smtp.office365.com", port: 587, secure: false, requireTls: true });
    expect(smtpConfigProblem(c)).toBe("OAuth 2.0 incompleto: falta SMTP_OAUTH_TENANT_ID, SMTP_OAUTH_CLIENT_SECRET.");
    expect(() => createSmtpTransport(c)).toThrow(SmtpConfigError);
    expect(smtpConfigProblem({ host: "smtp.x", user: "a", password: "b" })).toBeNull();
  });

  it("pede o token à Microsoft com os dados do aplicativo e entra no SMTP com ele", async () => {
    const asked: SmtpConfig[] = [];
    setOAuthTokenFetcherForTests(async (c) => {
      asked.push(c);
      return { accessToken: "token-1", expiresInSeconds: 3600 };
    });
    const t = createSmtpTransport(oauth());
    await t.sendMail({ from: "sistema@paluama.com.br", to: "gestor@paluama.com.br", subject: "Teste", text: "ok" });
    await t.sendMail({ from: "sistema@paluama.com.br", to: "gestor@paluama.com.br", subject: "Teste 2", text: "ok" });
    expect(asked).toHaveLength(1); // o token é reaproveitado até perto de vencer
    expect(asked[0]).toMatchObject({ oauthTenantId: "tenant-x", oauthClientId: "app-y" });
    expect(logins.at(-1)).toEqual({ user: "sistema@paluama.com.br", token: "token-1" });
    expect(received.at(-1)).toContain("Subject: Teste 2");
    t.close();
  });

  it("token recusado: pede um novo e tenta de novo", async () => {
    let n = 0;
    setOAuthTokenFetcherForTests(async () => ({ accessToken: `token-${++n}`, expiresInSeconds: 3600 }));
    validToken = "token-2";
    const t = createSmtpTransport(oauth());
    await t.sendMail({ from: "sistema@paluama.com.br", to: "gestor@paluama.com.br", subject: "Renovado", text: "ok" });
    expect(n).toBe(2);
    expect(received.at(-1)).toContain("Subject: Renovado");
    t.close();
  });

  it("Microsoft recusa o aplicativo: o erro explica, sem mostrar o segredo", async () => {
    setOAuthTokenFetcherForTests(async () => {
      throw new Error("A Microsoft recusou o pedido de acesso (invalid_client). AADSTS7000215: Invalid client secret provided.");
    });
    const t = createSmtpTransport(oauth());
    const error = await t.sendMail({ from: "a@b.c", to: "d@e.f", subject: "x", text: "x" }).catch((e: Error) => e);
    expect(String(error)).toContain("invalid_client");
    expect(String(error)).not.toContain("segredo-z");
    t.close();
  });
});
