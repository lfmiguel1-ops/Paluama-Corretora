/**
 * Prazo de guarda (retenção) de históricos e registros, configurável pelo administrador.
 * A limpeza roda uma vez por dia no worker. 0 = guardar para sempre.
 * Documentos, versões e PDFs NUNCA são apagados por esta rotina.
 */
import { eq, lt, sql } from "drizzle-orm";
import {
  aiUsageLogs,
  auditLogs,
  conversations,
  documentProcessingJobs,
  emailDeliveryLogs,
  getDb,
  loginAttempts,
  systemSettings,
} from "@paluama/db";

export interface RetentionSettings {
  /** Tentativas de login (usadas no bloqueio por senha errada). */
  loginAttemptsDays: number;
  /** Trilha de auditoria. */
  auditDays: number;
  /** Consultas, respostas, fontes, avaliações e links internos. 0 = para sempre. */
  conversationsDays: number;
  /** Registro de e-mails enviados. */
  emailLogsDays: number;
  /** Consumo da IA (base dos relatórios de custo). 0 = para sempre. */
  aiUsageDays: number;
  /** Histórico técnico de processamento de PDFs. */
  processingJobsDays: number;
}

export const RETENTION_DEFAULTS: RetentionSettings = {
  loginAttemptsDays: 90,
  auditDays: 1825,
  conversationsDays: 0,
  emailLogsDays: 730,
  aiUsageDays: 0,
  processingJobsDays: 365,
};

export async function getRetentionSettings(): Promise<RetentionSettings> {
  const row = await getDb().query.systemSettings.findFirst({ where: eq(systemSettings.key, "retencao") });
  return { ...RETENTION_DEFAULTS, ...((row?.value as Partial<RetentionSettings> | undefined) ?? {}) };
}

function cutoff(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export type RetentionResult = Record<keyof RetentionSettings, number>;

export async function runRetention(now = new Date()): Promise<RetentionResult> {
  const s = await getRetentionSettings();
  const db = getDb();
  const result: RetentionResult = { loginAttemptsDays: 0, auditDays: 0, conversationsDays: 0, emailLogsDays: 0, aiUsageDays: 0, processingJobsDays: 0 };
  const del = async (key: keyof RetentionSettings, fn: (before: Date) => Promise<{ rowCount: number | null }>) => {
    if (s[key] > 0) result[key] = (await fn(cutoff(s[key], now))).rowCount ?? 0;
  };
  await del("loginAttemptsDays", (d) => db.delete(loginAttempts).where(lt(loginAttempts.createdAt, d)));
  await del("auditDays", (d) => db.delete(auditLogs).where(lt(auditLogs.createdAt, d)));
  // Apaga a consulta inteira (mensagens, fontes, avaliações e links vão junto, em cascata).
  await del("conversationsDays", (d) => db.delete(conversations).where(lt(conversations.createdAt, d)));
  await del("emailLogsDays", (d) => db.delete(emailDeliveryLogs).where(lt(emailDeliveryLogs.createdAt, d)));
  await del("aiUsageDays", (d) => db.delete(aiUsageLogs).where(lt(aiUsageLogs.createdAt, d)));
  await del("processingJobsDays", (d) => db.delete(documentProcessingJobs).where(lt(documentProcessingJobs.startedAt, d)));
  // Os limites diários do limitador de login também são renovados.
  await db.execute(sql`delete from rate_limits where last_request < ${now.getTime() - 24 * 60 * 60 * 1000}`);
  return result;
}
