import "server-only";
import { and, desc, eq, gt } from "drizzle-orm";
import { getDb, loginAttempts } from "@paluama/db";

/** Após este número de senhas erradas seguidas, a conta fica bloqueada temporariamente. */
export const MAX_FAILED_ATTEMPTS = 5;
/** Janela de contagem e duração do bloqueio, em minutos. */
export const LOCKOUT_MINUTES = 15;

/**
 * Retorna até quando a conta está bloqueada (ou null se não estiver).
 * Conta as falhas desde o último login bem-sucedido, dentro da janela.
 */
export async function getLockoutUntil(email: string, now = new Date()): Promise<Date | null> {
  const windowStart = new Date(now.getTime() - LOCKOUT_MINUTES * 60_000);
  const recent = await getDb()
    .select({ success: loginAttempts.success, createdAt: loginAttempts.createdAt })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.email, email.toLowerCase()), gt(loginAttempts.createdAt, windowStart)))
    .orderBy(desc(loginAttempts.createdAt))
    .limit(MAX_FAILED_ATTEMPTS);

  const failures: Date[] = [];
  for (const attempt of recent) {
    if (attempt.success) break;
    failures.push(attempt.createdAt);
  }
  if (failures.length < MAX_FAILED_ATTEMPTS) return null;
  const lastFailure = failures[0];
  return new Date(lastFailure.getTime() + LOCKOUT_MINUTES * 60_000);
}

export async function recordLoginAttempt(email: string, success: boolean, ipAddress: string | null) {
  await getDb()
    .insert(loginAttempts)
    .values({ email: email.toLowerCase().slice(0, 320), success, ipAddress });
}
