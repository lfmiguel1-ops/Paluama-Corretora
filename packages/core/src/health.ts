/**
 * Saúde do processamento: além de "o worker está ligado", confere se a fila está ANDANDO
 * e se há espaço em disco. Problemas aparecem em /saude (o Docker marca o worker como
 * "unhealthy") e geram um aviso por e-mail aos administradores, no máximo uma vez por dia.
 */
import { mkdir, statfs } from "node:fs/promises";
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { documentVersions, getDb, users } from "@paluama/db";
import { escapeHtml, sendCoreMail } from "./mailer";
import { storageRoot } from "./storage";

/** Uma versão esperando mais que isso para ser processada indica fila parada. */
export const STUCK_AFTER_MS = 3 * 60 * 60 * 1000;
/** Acima deste uso do disco dos PDFs, avisa (padrão 90; ajustável por DISK_ALERT_PERCENT). */
const diskAlertPercent = () => Number(process.env.DISK_ALERT_PERCENT ?? 90);

export interface HealthReport {
  ok: boolean;
  problems: string[];
  stuckVersions: number;
  diskUsedPercent: number | null;
}

export async function checkHealth(now = new Date(), opts: { diskAlertPercent?: number } = {}): Promise<HealthReport> {
  const diskLimit = opts.diskAlertPercent ?? diskAlertPercent();
  const problems: string[] = [];
  const before = new Date(now.getTime() - STUCK_AFTER_MS);
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(documentVersions)
    .where(
      or(
        and(eq(documentVersions.processingStatus, "recebido"), lt(documentVersions.createdAt, before)),
        and(inArray(documentVersions.processingStatus, ["em_processamento"]), lt(documentVersions.processingStartedAt, before)),
      ),
    );
  const stuckVersions = row?.n ?? 0;
  if (stuckVersions > 0) {
    problems.push(`${stuckVersions} documento(s) aguardando processamento há mais de ${STUCK_AFTER_MS / 3_600_000} horas: a fila parece parada.`);
  }

  let diskUsedPercent: number | null = null;
  try {
    // Instalação nova: a pasta só seria criada no primeiro envio de PDF.
    await mkdir(storageRoot(), { recursive: true, mode: 0o750 });
    const s = await statfs(storageRoot());
    // Mesma conta do comando "df": usado / (usado + disponível), sem o espaço reservado ao sistema.
    const used = s.blocks - s.bfree;
    diskUsedPercent = Math.round((used / (used + s.bavail)) * 100);
    if (diskUsedPercent >= diskLimit) problems.push(`O disco dos PDFs está com ${diskUsedPercent}% de uso.`);
  } catch (error) {
    problems.push(`Não foi possível ler a pasta dos PDFs: ${(error as Error).message}`);
  }
  return { ok: problems.length === 0, problems, stuckVersions, diskUsedPercent };
}

let lastAlertAt = 0;
/** Só para testes. */
export function resetHealthAlertForTests() {
  lastAlertAt = 0;
}

/** Envia o aviso aos administradores (no máximo um por dia enquanto o problema continuar). */
export async function alertIfUnhealthy(report: HealthReport, now = Date.now()): Promise<boolean> {
  if (report.ok || now - lastAlertAt < 24 * 60 * 60 * 1000) return false;
  const admins = await getDb()
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.status, "ativo"), eq(users.role, "administrador")));
  if (admins.length === 0) return false;
  const text =
    "A Central de Inteligência encontrou um problema no servidor:\n\n" +
    report.problems.map((p) => `- ${p}`).join("\n") +
    "\n\nEncaminhe à TI. Os detalhes estão no registro do worker (docker compose logs worker).";
  let sent = false;
  for (const { email } of admins) {
    sent =
      (await sendCoreMail({
        to: email,
        subject: "Alerta da Central de Inteligência Paluama",
        text,
        html: `<p>A Central de Inteligência encontrou um problema no servidor:</p><ul>${report.problems.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul><p>Encaminhe à TI. Os detalhes estão no registro do worker (<code>docker compose logs worker</code>).</p>`,
      }).catch((error) => {
        console.error("[saúde] aviso por e-mail falhou", error);
        return false;
      })) || sent;
  }
  if (sent) lastAlertAt = now;
  return sent;
}
