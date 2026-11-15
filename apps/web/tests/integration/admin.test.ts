import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  aiUsageLogs,
  answerFeedback,
  auditLogs,
  conversations,
  getDb,
  loginAttempts,
  messages,
  systemSettings,
} from "@paluama/db";
import { getRetentionSettings, runRetention } from "@paluama/core/retention";
import { saveAiSettings, saveRetentionSettings, sendTestEmail, SettingsError } from "@/lib/server/admin-settings";
import { getAiSettings } from "@/lib/server/ai/settings";
import { resetEnvForTests } from "@/lib/server/env";
import { saveLine } from "@/lib/server/library/catalog";
import { buildReports } from "@/lib/server/reports";
import { createActiveUser, seedAdmin } from "../helpers";
import { sentEmails } from "../setup";

const DAY = 24 * 60 * 60 * 1000;
const FILTERS = { lineId: "", insurerIds: [], productId: null, mode: "simples", includeHistorical: false } as never;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

async function actors() {
  const admin = await seedAdmin();
  const gestor = await createActiveUser(admin, { role: "gestor_documental" });
  const func = await createActiveUser(admin, { role: "funcionario" });
  const asActor = (u: { id: string; role: string; email: string }) => ({ id: u.id, role: u.role, email: u.email });
  return { admin: { ...admin, email: "admin@paluama.com.br" }, gestor: asActor(gestor), func: asActor(func) };
}

const validAi = { answerModel: "claude-sonnet-5-5", auxModel: "claude-haiku-5-5", effort: "high", maxChunks: "12", dailyQueriesPerUser: "40", monthlyBudgetUsd: "150" };

describe("configurações", () => {
  afterEach(() => {
    delete process.env.SMTP_HOST;
    resetEnvForTests();
  });

  it("administrador altera modelos e limites; a consulta passa a usar os novos valores", async () => {
    const { admin } = await actors();
    await saveAiSettings(validAi, admin);
    const ai = await getAiSettings();
    expect(ai).toMatchObject({ answerModel: "claude-sonnet-5-5", effort: "high", maxChunks: 12, dailyQueriesPerUser: 40, monthlyBudgetUsd: 150 });
    const audit = await getDb().select().from(auditLogs).where(eq(auditLogs.action, "settings.update"));
    expect(audit).toHaveLength(1);
  });

  it("recusa valores fora dos limites e modelos desconhecidos", async () => {
    const { admin } = await actors();
    await expect(saveAiSettings({ ...validAi, maxChunks: "2" }, admin)).rejects.toThrow("Trechos por pergunta: mínimo 6.");
    await expect(saveAiSettings({ ...validAi, answerModel: "gpt-qualquer" }, admin)).rejects.toThrow(SettingsError);
    await expect(saveRetentionSettings({ loginAttemptsDays: 90, auditDays: 30, conversationsDays: 0, emailLogsDays: 730, aiUsageDays: 0, processingJobsDays: 365 }, admin)).rejects.toThrow(
      "Auditoria: mínimo 365.",
    );
    await expect(saveRetentionSettings({ loginAttemptsDays: 90, auditDays: 400, conversationsDays: 5, emailLogsDays: 730, aiUsageDays: 0, processingJobsDays: 365 }, admin)).rejects.toThrow(
      "Consultas: use 0 (para sempre) ou de 30 a 3650 dias.",
    );
    expect(await getDb().select().from(systemSettings)).toHaveLength(0);
  });

  it("só o administrador altera configurações", async () => {
    const { gestor, func } = await actors();
    await expect(saveAiSettings(validAi, gestor)).rejects.toThrow("Somente administradores");
    await expect(saveAiSettings(validAi, func)).rejects.toThrow("Somente administradores");
    await expect(sendTestEmail(gestor)).rejects.toThrow("Somente administradores");
  });

  it("e-mail de teste: avisa quando o SMTP não está configurado e envia para o próprio administrador quando está", async () => {
    const { admin } = await actors();
    sentEmails.length = 0;
    await expect(sendTestEmail(admin)).rejects.toThrow("O SMTP ainda não foi configurado");

    process.env.SMTP_HOST = "smtp.exemplo.invalid";
    resetEnvForTests();
    await sendTestEmail(admin);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toContain("admin@paluama.com.br");
    const audit = await getDb().select().from(auditLogs).where(eq(auditLogs.action, "settings.test_email"));
    expect(audit).toHaveLength(1);
  });
});

describe("retenção", () => {
  it("apaga só o que passou do prazo; 0 guarda para sempre", async () => {
    const { admin, func } = await actors();
    await saveRetentionSettings({ loginAttemptsDays: 30, auditDays: 365, conversationsDays: 0, emailLogsDays: 730, aiUsageDays: 365, processingJobsDays: 365 }, admin);
    expect((await getRetentionSettings()).loginAttemptsDays).toBe(30);

    const db = getDb();
    await db.insert(loginAttempts).values([
      { email: "x@paluama.com.br", success: false, createdAt: daysAgo(40) },
      { email: "x@paluama.com.br", success: true, createdAt: daysAgo(5) },
    ]);
    await db.insert(auditLogs).values([
      { action: "auth.login", createdAt: daysAgo(400) },
      { action: "auth.login", createdAt: daysAgo(100) },
    ]);
    const [old] = await db.insert(conversations).values({ userId: func.id, title: "Pergunta antiga", filters: FILTERS, createdAt: daysAgo(2000) }).returning();
    await db.insert(aiUsageLogs).values([
      { operation: "resposta", model: "claude-opus-5-5", status: "ok", createdAt: daysAgo(500) },
      { operation: "resposta", model: "claude-opus-5-5", status: "ok", createdAt: daysAgo(10) },
    ]);
    const auditBefore = (await db.select().from(auditLogs)).length;

    const result = await runRetention();
    expect(result.loginAttemptsDays).toBe(1);
    expect(result.auditDays).toBe(1);
    expect(result.aiUsageDays).toBe(1);
    expect(result.conversationsDays).toBe(0);
    expect(await db.select().from(loginAttempts).where(eq(loginAttempts.email, "x@paluama.com.br"))).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(auditBefore - 1);
    // Consultas ficam guardadas para sempre (prazo 0).
    expect(await db.select().from(conversations).where(eq(conversations.id, old.id))).toHaveLength(1);
  });
});

describe("relatórios", () => {
  it("mostra consultas, perguntas sem resposta, avaliações e custo, sem o nome de quem perguntou", async () => {
    const { admin, gestor, func } = await actors();
    const lineId = await saveLine({ name: "Residencial" }, admin);
    const db = getDb();
    const [c1] = await db.insert(conversations).values({ userId: func.id, title: "Cobre enchente?", lineId, filters: FILTERS }).returning();
    const [c2] = await db.insert(conversations).values({ userId: func.id, title: "Qual a franquia de vidros?", filters: FILTERS }).returning();
    const [c3] = await db.insert(conversations).values({ userId: func.id, title: "Pergunta antiga", filters: FILTERS, createdAt: daysAgo(60) }).returning();
    const [m1] = await db.insert(messages).values({ conversationId: c1.id, role: "assistant", content: "…", status: "concluida" }).returning();
    await db.insert(messages).values({ conversationId: c2.id, role: "assistant", content: "…", status: "sem_evidencia" });
    await db.insert(messages).values({ conversationId: c3.id, role: "assistant", content: "…", status: "sem_evidencia", createdAt: daysAgo(60) });
    await db.insert(answerFeedback).values({ messageId: m1.id, userId: func.id, rating: "incorreta", comment: "Faltou a carência" });
    await db.insert(aiUsageLogs).values([
      { operation: "resposta", model: "claude-opus-5-5", status: "ok", inputTokens: 10000, outputTokens: 800, costUsd: "0.056" },
      { operation: "analise_pergunta", model: "claude-haiku-5-5", status: "ok", inputTokens: 500, outputTokens: 100, costUsd: "0.0001" },
    ]);

    const r = await buildReports(gestor.role, 30);
    expect(r.consults).toMatchObject({ total: 2, answered: 1, no_evidence: 1, users: 1 });
    expect(r.unanswered.map((u) => u.question)).toEqual(["Qual a franquia de vidros?"]);
    expect(r.feedback).toEqual({ util: 0, nao_util: 0, incorreta: 1 });
    expect(r.wrong[0]).toMatchObject({ question: "Cobre enchente?", comment: "Faltou a carência" });
    expect(r.cost.period).toBeCloseTo(0.0561, 4);
    expect(r.cost.perAnsweredQuery).toBeCloseTo(0.0561, 4);
    expect(r.usage[0]).toMatchObject({ model: "claude-opus-5-5", operation: "resposta", calls: 1 });
    expect(r.byLine.find((l) => l.name === "Residencial")).toMatchObject({ documents: 0 });
    // Nenhum dado pessoal de quem perguntou.
    expect(JSON.stringify(r)).not.toContain(func.email);
    expect(JSON.stringify(r)).not.toContain("Pessoa de Teste");

    const year = await buildReports(admin.role, 90);
    expect(year.consults.total).toBe(3);
  });

  it("funcionário não vê relatórios", async () => {
    const { func } = await actors();
    await expect(buildReports(func.role, 30)).rejects.toThrow("Sem permissão");
  });
});
