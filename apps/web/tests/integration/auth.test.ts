import { and, desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { accounts, auditLogs, getDb, sessions, users, verifications } from "@paluama/db";
import { MAX_FAILED_ATTEMPTS } from "@/lib/server/login-lockout";
import { setUserStatus } from "@/lib/server/users";
import {
  callAuth,
  cookieFrom,
  createActiveUser,
  nextIp,
  seedAdmin,
  signIn,
  STRONG_PASSWORD,
  tokenFromLastEmail,
} from "../helpers";
import { sentEmails } from "../setup";

describe("login", () => {
  it("entra com e-mail e senha corretos, cria sessão e registra auditoria", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);

    const res = await signIn(user.email, STRONG_PASSWORD);
    expect(res.status).toBe(200);

    const setCookies = res.headers.getSetCookie();
    const sessionCookie = setCookies.find((c) => c.startsWith("paluama.session_token="));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);

    const me = await callAuth("/get-session", { cookie: cookieFrom(res.headers) });
    expect((me.json?.user as { email: string }).email).toBe(user.email);

    const fresh = await getDb().query.users.findFirst({ where: eq(users.id, user.id) });
    expect(fresh?.lastLoginAt).toBeInstanceOf(Date);
    const audit = await getDb().query.auditLogs.findFirst({
      where: and(eq(auditLogs.action, "auth.login"), eq(auditLogs.actorUserId, user.id)),
    });
    expect(audit).toBeDefined();
  });

  it("armazena a senha com Argon2id, nunca em texto puro", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const account = await getDb().query.accounts.findFirst({ where: eq(accounts.userId, user.id) });
    expect(account?.password).toMatch(/^\$argon2id\$/);
    expect(account?.password).not.toContain(STRONG_PASSWORD);
  });

  it("recusa senha errada com mensagem genérica e registra a falha", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const res = await signIn(user.email, "senha errada 123456");
    expect(res.status).toBe(401);
    const failure = await getDb().query.auditLogs.findFirst({ where: eq(auditLogs.action, "auth.login_failed") });
    expect(failure?.details).toMatchObject({ email: user.email });
    // A auditoria nunca guarda a senha digitada.
    expect(JSON.stringify(failure?.details)).not.toContain("senha errada");
  });

  it(`bloqueia a conta após ${MAX_FAILED_ATTEMPTS} senhas erradas, mesmo vindo de IPs diferentes`, async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      const res = await signIn(user.email, `errada ${i} abcdefgh`, nextIp());
      expect(res.status).toBe(401);
    }
    const blocked = await signIn(user.email, STRONG_PASSWORD, nextIp());
    expect(blocked.status).toBe(429);
    expect(blocked.json?.code).toBe("ACCOUNT_TEMPORARILY_LOCKED");
  });

  it("não permite cadastro público", async () => {
    const res = await callAuth("/sign-up/email", {
      body: { name: "Intruso", email: "intruso@exemplo.com", password: STRONG_PASSWORD },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const count = await getDb().select().from(users).where(eq(users.email, "intruso@exemplo.com"));
    expect(count).toHaveLength(0);
  });

  it("recusa login disparado por outro site (proteção CSRF)", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const res = await callAuth("/sign-in/email", {
      body: { email: user.email, password: STRONG_PASSWORD },
      origin: "https://site-malicioso.example",
      fetchSite: "cross-site",
    });
    expect(res.status).toBe(403);
  });

  it("aceita login pelo endereço alternativo cadastrado em TRUSTED_ORIGINS", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const res = await callAuth("/sign-in/email", {
      body: { email: user.email, password: STRONG_PASSWORD },
      origin: "https://acesso-interno.example",
      fetchSite: "cross-site",
    });
    expect(res.status).toBe(200);
  });

  it("recusa ação com sessão aberta vinda de outra origem (proteção CSRF)", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const login = await signIn(user.email, STRONG_PASSWORD);
    const res = await callAuth("/sign-out", {
      body: {},
      cookie: cookieFrom(login.headers),
      origin: "https://site-malicioso.example",
      fetchSite: "cross-site",
    });
    expect(res.status).toBe(403);
  });
});

describe("suspensão de usuários", () => {
  it("suspender encerra as sessões abertas na hora e impede novo login", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const login = await signIn(user.email, STRONG_PASSWORD);
    const cookie = cookieFrom(login.headers);
    expect((await callAuth("/get-session", { cookie })).json).not.toBeNull();

    await setUserStatus(user.id, "suspenso", admin);

    const after = await callAuth("/get-session", { cookie });
    expect(after.json).toBeNull();
    expect(await getDb().select().from(sessions).where(eq(sessions.userId, user.id))).toHaveLength(0);

    const retry = await signIn(user.email, STRONG_PASSWORD);
    expect(retry.status).toBe(403);
    expect(retry.json?.code).toBe("ACCOUNT_NOT_ACTIVE");
  });

  it("reativar permite entrar de novo", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    await setUserStatus(user.id, "inativo", admin);
    await setUserStatus(user.id, "ativo", admin);
    expect((await signIn(user.email, STRONG_PASSWORD)).status).toBe(200);
  });
});

describe("recuperação de senha", () => {
  it("envia link temporário, troca a senha e derruba sessões antigas", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    const oldLogin = await signIn(user.email, STRONG_PASSWORD);
    const oldCookie = cookieFrom(oldLogin.headers);

    sentEmails.length = 0;
    const req = await callAuth("/request-password-reset", { body: { email: user.email } });
    expect(req.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe(user.email);
    const token = tokenFromLastEmail();

    // O token não fica legível no banco (só o hash).
    const stored = await getDb().select().from(verifications);
    expect(stored.some((v) => v.identifier.includes(token))).toBe(false);

    const newPassword = "nova senha segura 2026";
    const reset = await callAuth("/reset-password", { body: { token, newPassword } });
    expect(reset.status).toBe(200);

    expect((await callAuth("/get-session", { cookie: oldCookie })).json).toBeNull();
    expect((await signIn(user.email, STRONG_PASSWORD)).status).toBe(401);
    expect((await signIn(user.email, newPassword)).status).toBe(200);

    // O mesmo link não pode ser usado de novo.
    const reuse = await callAuth("/reset-password", { body: { token, newPassword: "outra senha valida 99" } });
    expect(reuse.status).toBe(400);
  });

  it("responde igual para e-mail inexistente (não revela quem tem conta)", async () => {
    const res = await callAuth("/request-password-reset", { body: { email: "naoexiste@paluama.com.br" } });
    expect(res.status).toBe(200);
    expect(sentEmails).toHaveLength(0);
  });

  it("não envia link para usuário suspenso", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    await setUserStatus(user.id, "suspenso", admin);
    sentEmails.length = 0;
    await callAuth("/request-password-reset", { body: { email: user.email } });
    expect(sentEmails).toHaveLength(0);
  });

  it("recusa senha fraca na redefinição", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    await callAuth("/request-password-reset", { body: { email: user.email } });
    const reset = await callAuth("/reset-password", { body: { token: tokenFromLastEmail(), newPassword: "somenteletrasaqui" } });
    expect(reset.status).toBe(400);
    expect(reset.json?.code).toBe("WEAK_PASSWORD");
  });
});

describe("auditoria", () => {
  it("registra quem suspendeu quem", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    await setUserStatus(user.id, "suspenso", admin);
    const [entry] = await getDb()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "user.suspend"))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(entry.actorUserId).toBe(admin.id);
    expect(entry.targetId).toBe(user.id);
  });
});

