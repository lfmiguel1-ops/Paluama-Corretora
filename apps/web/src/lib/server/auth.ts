import "server-only";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { getDb, schema, users } from "@paluama/db";
import { writeAudit } from "./audit";
import { sendPasswordResetEmail } from "./email";
import { env, isProduction } from "./env";
import { getLockoutUntil, LOCKOUT_MINUTES, recordLoginAttempt } from "./login-lockout";
import { checkPassword } from "@/lib/shared/password-policy";
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, verifyPassword } from "./password";
import { clientIpFromHeaders, userAgentFromHeaders } from "./request-info";

/** Validade do link de recuperação de senha. */
export const PASSWORD_RESET_MINUTES = 30;
/** Duração máxima de uma sessão sem uso; renovada a cada hora de atividade. */
export const SESSION_HOURS = 12;

/**
 * Registro de logins, falhas e troca de senha na auditoria.
 * Fica num plugin (e não em `hooks.after`) para ver a resposta final do login, depois de
 * qualquer outro plugin que venha a ser adicionado antes dele.
 */
function auditPlugin(): BetterAuthPlugin {
  return {
    id: "paluama-auditoria",
    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === "/sign-in/email" || ctx.path === "/change-password",
          handler: createAuthMiddleware(async (ctx) => {
            const ipAddress = clientIpFromHeaders(ctx.headers);
            const userAgent = userAgentFromHeaders(ctx.headers);
            const returned = ctx.context.returned;
            const failed = isAPIError(returned);

            if (ctx.path === "/change-password") {
              const userId = ctx.context.session?.user.id;
              if (userId && !failed) {
                await writeAudit({ action: "auth.password_changed", actorUserId: userId, ipAddress, userAgent });
              }
              return;
            }

            // /sign-in/email
            const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "").toLowerCase();
            const blockedByStatus = failed && (returned as APIError).body?.code === "ACCOUNT_NOT_ACTIVE";
            // Senha certa de conta suspensa não conta como "senha errada" para o bloqueio.
            if (email) await recordLoginAttempt(email, !failed || blockedByStatus, ipAddress);
            if (failed) {
              await writeAudit({
                action: blockedByStatus ? "auth.login_blocked_status" : "auth.login_failed",
                ipAddress,
                userAgent,
                details: { email },
              });
              return;
            }
            const userId = ctx.context.newSession?.user.id;
            if (!userId) return;
            await getDb().update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
            await writeAudit({ action: "auth.login", actorUserId: userId, ipAddress, userAgent });
          }),
        },
      ],
    },
  };
}

function createAuth() {
  const e = env();
  return betterAuth({
    appName: "Central de Inteligência em Seguros Paluama",
    baseURL: e.APP_URL,
    trustedOrigins: [e.APP_URL, ...e.TRUSTED_ORIGINS],
    secret: e.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), { provider: "pg", schema, usePlural: true }),
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: "paluama",
      useSecureCookies: isProduction(),
      // Proteções contra CSRF sempre ligadas (inclusive nos testes, para valerem como em produção).
      disableOriginCheck: false,
      disableCSRFCheck: false,
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: [e.TRUSTED_IP_HEADER] },
    },
    user: {
      additionalFields: {
        // input: false impede que o próprio usuário altere estes campos pela API.
        role: { type: "string", required: false, defaultValue: "funcionario", input: false },
        status: { type: "string", required: false, defaultValue: "ativo", input: false },
        department: { type: "string", required: false, input: false },
        lastLoginAt: { type: "date", required: false, input: false },
      },
    },
    session: {
      expiresIn: SESSION_HOURS * 60 * 60,
      updateAge: 60 * 60,
      // Sem cache em cookie: suspender um usuário derruba o acesso na hora.
      cookieCache: { enabled: false },
    },
    verification: { storeIdentifier: "hashed" },
    emailAndPassword: {
      enabled: true,
      // Não há cadastro público: contas só são criadas pelo administrador.
      disableSignUp: true,
      autoSignIn: false,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
      resetPasswordTokenExpiresIn: PASSWORD_RESET_MINUTES * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }, request) => {
        // Só envia para contas ativas; a resposta ao navegador é sempre a mesma.
        const record = await getDb().query.users.findFirst({ where: eq(users.id, user.id) });
        if (!record || record.status !== "ativo") return;
        await sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          url: `${e.APP_URL}/redefinir-senha?token=${encodeURIComponent(token)}`,
          expiresInMinutes: PASSWORD_RESET_MINUTES,
        });
        await writeAudit({
          action: "auth.password_reset_requested",
          actorUserId: user.id,
          targetType: "user",
          targetId: user.id,
          ipAddress: clientIpFromHeaders(request?.headers),
        });
      },
      onPasswordReset: async ({ user }, request) => {
        await writeAudit({
          action: "auth.password_reset",
          actorUserId: user.id,
          targetType: "user",
          targetId: user.id,
          ipAddress: clientIpFromHeaders(request?.headers),
        });
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 120,
      customRules: {
        // Padrão: 10 tentativas de login por minuto por IP (ajustável só para testes automatizados).
        "/sign-in/email": { window: 60, max: Number(process.env.AUTH_SIGNIN_RATE_LIMIT ?? 10) },
        "/request-password-reset": { window: 300, max: 5 },
        "/reset-password": { window: 300, max: 10 },
      },
    },
    databaseHooks: {
      session: {
        create: {
          // Usuários suspensos ou inativos nunca recebem sessão, mesmo com a senha correta.
          before: async (session) => {
            const record = await getDb().query.users.findFirst({ where: eq(users.id, session.userId) });
            if (!record || record.status !== "ativo") {
              throw new APIError("FORBIDDEN", {
                code: "ACCOUNT_NOT_ACTIVE",
                message: "Acesso não autorizado. Procure o administrador.",
              });
            }
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/reset-password" || ctx.path === "/change-password") {
          const newPassword = (ctx.body as { newPassword?: unknown } | undefined)?.newPassword;
          const problem = typeof newPassword === "string" ? checkPassword(newPassword) : "Informe a nova senha.";
          if (problem) throw new APIError("BAD_REQUEST", { code: "WEAK_PASSWORD", message: problem });
          return;
        }
        if (ctx.path !== "/sign-in/email") return;
        const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "").toLowerCase();
        if (!email) return;
        const lockedUntil = await getLockoutUntil(email);
        if (lockedUntil) {
          await writeAudit({
            action: "auth.login_locked",
            ipAddress: clientIpFromHeaders(ctx.headers),
            userAgent: userAgentFromHeaders(ctx.headers),
            details: { email },
          });
          throw new APIError("TOO_MANY_REQUESTS", {
            code: "ACCOUNT_TEMPORARILY_LOCKED",
            message: `Muitas tentativas com senha incorreta. Tente novamente em até ${LOCKOUT_MINUTES} minutos ou use "Esqueci minha senha".`,
          });
        }
      }),
    },
    plugins: [
      auditPlugin(),
      // Precisa ser o último plugin: grava cookies a partir de Server Actions.
      nextCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { __paluamaAuth?: Auth };

/** Instância única (criada sob demanda para não exigir .env durante o build). */
export function getAuth(): Auth {
  globalForAuth.__paluamaAuth ??= createAuth();
  return globalForAuth.__paluamaAuth;
}
