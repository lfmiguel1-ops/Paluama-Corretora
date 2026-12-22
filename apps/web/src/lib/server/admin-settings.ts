import "server-only";
import { z } from "zod";
import { getDb, systemSettings } from "@paluama/db";
import { getRetentionSettings, RETENTION_DEFAULTS, type RetentionSettings } from "@paluama/core/retention";
import { can } from "@/lib/shared/permissions";
import { DEFAULT_AI_SETTINGS, getAiSettings, isAiConfigured, type AiSettings } from "./ai/settings";
import { writeAudit } from "./audit";
import { sendEmail } from "./email";
import { env } from "./env";

/** Erro com mensagem pronta para a tela. */
export class SettingsError extends Error {}

export interface SettingsActor {
  id: string;
  role: string;
  email: string;
  ipAddress?: string | null;
}

function assertAdmin(actor: SettingsActor) {
  if (!can(actor.role, "settings.manage")) throw new SettingsError("Somente administradores alteram as configurações.");
}

export const ANSWER_MODELS = [
  { id: "claude-opus-5-5", label: "Opus 5.5 (mais preciso)" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5 (metade do custo)" },
] as const;
export const AUX_MODELS = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5 (mais barato)" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
] as const;

const int = (min: number, max: number, label: string) =>
  z.coerce.number({ error: `${label}: informe um número.` }).int(`${label}: use um número inteiro.`).min(min, `${label}: mínimo ${min}.`).max(max, `${label}: máximo ${max}.`);

const aiSchema = z.object({
  answerModel: z.enum(ANSWER_MODELS.map((m) => m.id) as [string, ...string[]], { error: "Modelo inválido." }),
  auxModel: z.enum(AUX_MODELS.map((m) => m.id) as [string, ...string[]], { error: "Modelo inválido." }),
  effort: z.enum(["low", "medium", "high"], { error: "Profundidade inválida." }),
  maxChunks: int(6, 30, "Trechos por pergunta"),
  dailyQueriesPerUser: int(1, 1000, "Consultas por funcionário por dia"),
  monthlyBudgetUsd: int(1, 100000, "Teto mensal"),
});

/** Zero (para sempre) ou um prazo mínimo seguro. */
const daysOrForever = (min: number, label: string) =>
  z.coerce
    .number({ error: `${label}: informe um número.` })
    .int()
    .refine((v) => v === 0 || (v >= min && v <= 3650), `${label}: use 0 (para sempre) ou de ${min} a 3650 dias.`);

const retentionSchema = z.object({
  loginAttemptsDays: int(30, 3650, "Tentativas de login"),
  // A auditoria precisa ser guardada por pelo menos 1 ano.
  auditDays: int(365, 3650, "Auditoria"),
  conversationsDays: daysOrForever(30, "Consultas"),
  emailLogsDays: int(90, 3650, "Envios de e-mail"),
  aiUsageDays: daysOrForever(365, "Consumo da IA"),
  processingJobsDays: int(30, 3650, "Histórico de processamento"),
});

async function save(key: string, value: object, actor: SettingsActor, section: string) {
  await getDb()
    .insert(systemSettings)
    .values({ key, value, updatedBy: actor.id })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedBy: actor.id, updatedAt: new Date() } });
  await writeAudit({ action: "settings.update", actorUserId: actor.id, targetType: "system_settings", targetId: key, ipAddress: actor.ipAddress, details: { section, ...value } });
}

export async function saveAiSettings(input: Record<string, unknown>, actor: SettingsActor): Promise<AiSettings> {
  assertAdmin(actor);
  const parsed = aiSchema.safeParse(input);
  if (!parsed.success) throw new SettingsError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const value = { ...DEFAULT_AI_SETTINGS, ...parsed.data } as AiSettings;
  await save("ai", value, actor, "ia");
  return value;
}

export async function saveRetentionSettings(input: Record<string, unknown>, actor: SettingsActor): Promise<RetentionSettings> {
  assertAdmin(actor);
  const parsed = retentionSchema.safeParse(input);
  if (!parsed.success) throw new SettingsError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const value = { ...RETENTION_DEFAULTS, ...parsed.data };
  await save("retencao", value, actor, "retencao");
  return value;
}

/** Situação das integrações (sem nunca mostrar senhas ou chaves). */
export function integrationStatus() {
  const e = env();
  return {
    smtpConfigured: Boolean(e.SMTP_HOST),
    smtpHost: e.SMTP_HOST ?? null,
    smtpPort: e.SMTP_PORT ?? null,
    smtpAuth: e.SMTP_OAUTH_CLIENT_ID ? "OAuth 2.0 (Microsoft 365)" : e.SMTP_USER ? "usuário e senha" : "sem login",
    mailFrom: e.MAIL_FROM,
    aiConfigured: isAiConfigured(),
    maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 100),
    maxPdfPages: Number(process.env.MAX_PDF_PAGES ?? 2000),
    signinRateLimit: Number(process.env.AUTH_SIGNIN_RATE_LIMIT ?? 10),
  };
}

/** E-mail de teste para o próprio administrador, para conferir a configuração do SMTP. */
export async function sendTestEmail(actor: SettingsActor) {
  assertAdmin(actor);
  if (!env().SMTP_HOST) throw new SettingsError("O SMTP ainda não foi configurado no servidor (arquivo .env).");
  try {
    await sendEmail({
      to: actor.email,
      subject: "Teste de e-mail — Central de Inteligência Paluama",
      text: "Este é um e-mail de teste. Se você o recebeu, os convites e o envio de respostas por e-mail estão funcionando.",
      html: "<p>Este é um e-mail de teste. Se você o recebeu, os convites e o envio de respostas por e-mail estão funcionando.</p>",
    });
  } catch (error) {
    console.error("[configurações] e-mail de teste falhou", error);
    const detail = error instanceof Error ? error.message.split(/\r?\n/)[0].slice(0, 240) : "";
    throw new SettingsError(
      `O envio falhou. Confira a configuração do SMTP no arquivo .env do servidor.${detail ? ` Detalhe: ${detail}` : ""}`,
    );
  }
  await writeAudit({ action: "settings.test_email", actorUserId: actor.id, ipAddress: actor.ipAddress });
}

export async function currentSettings() {
  const [ai, retention] = await Promise.all([getAiSettings(), getRetentionSettings()]);
  return { ai, retention, integrations: integrationStatus() };
}
