import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aiUsageLogs, answerIndex, conversations, documentVersions, getDb, messages, messageSources, systemSettings } from "@paluama/db";
import { runConsult, type ConsultEvent } from "@/lib/server/ai/consult";
import { setLlmForTests, type LlmGateway } from "@/lib/server/ai/llm";
import { getTeamAnswer, listTeamAnswers, reuseTeamAnswer } from "@/lib/server/team-answers";
import { createActiveUser, seedAdmin } from "../helpers";
import { seedLibrary } from "../library-fixtures";

/** Claude simulado: conta as chamadas (nenhuma chamada real à API). */
function fakeLlm() {
  const calls = { answer: 0 };
  const usage = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 5 };
  const gateway: LlmGateway = {
    async analyze(_q, ctx) {
      return { analysis: { seguradorasMencionadas: [], termosTecnicos: [], pedeComparacao: false }, usage: { ...usage, model: ctx.model } };
    },
    async answer(req, onText) {
      calls.answer += 1;
      const text = `Resposta ${calls.answer}: há cobertura para alagamento [T1].`;
      onText(text);
      return { text, stopReason: "end_turn", usage: { ...usage, model: req.model } };
    },
  };
  return { gateway, calls };
}

async function consult(userId: string, input: Parameters<typeof runConsult>[1], evaluation?: Parameters<typeof runConsult>[4]) {
  const events: ConsultEvent[] = [];
  await runConsult({ id: userId, role: "funcionario" }, input, (e) => events.push(e), undefined, evaluation);
  return {
    events,
    end: events.find((e) => e.type === "fim") as Extract<ConsultEvent, { type: "fim" }> | undefined,
    suggestions: events.find((e) => e.type === "sugestoes") as Extract<ConsultEvent, { type: "sugestoes" }> | undefined,
  };
}

let llm: ReturnType<typeof fakeLlm>;
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "chave-falsa-de-teste";
  llm = fakeLlm();
  setLlmForTests(llm.gateway);
});
afterEach(() => {
  process.env.ANTHROPIC_API_KEY = "";
  setLlmForTests(undefined);
});

describe("reaproveitamento de respostas pela equipe", () => {
  it("mesma pergunta no mesmo escopo: mostra a resposta anterior sem chamar a IA nem gastar", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const colega = await createActiveUser(admin, { role: "funcionario", email: "colega@paluama.com.br" });
    const scope = { lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" as const };

    const first = await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope });
    expect(first.end).toMatchObject({ status: "concluida" });
    expect(first.end!.reused).toBeUndefined();
    expect(await getDb().select().from(answerIndex)).toHaveLength(1);
    const usageBefore = (await getDb().select().from(aiUsageLogs)).length;

    // Outra pessoa, mesma pergunta com maiúsculas/acentos/pontuação diferentes.
    const again = await consult(colega.id, { question: "a seguradora alfa cobre ALAGAMENTO", ...scope });
    expect(llm.calls.answer).toBe(1);
    expect(again.end).toMatchObject({ status: "concluida", text: first.end!.text });
    expect(again.end!.reused).toMatchObject({ fromMessageId: first.end!.messageId });
    expect(again.end!.sources.map((s) => s.label)).toEqual(["T1"]);
    expect((await getDb().select().from(aiUsageLogs)).length).toBe(usageBefore);

    // A cópia fica no histórico pessoal de quem perguntou agora, apontando para a original.
    const copy = await getDb().query.messages.findFirst({ where: eq(messages.id, again.end!.messageId) });
    expect(copy?.reusedFromMessageId).toBe(first.end!.messageId);
    const conv = await getDb().query.conversations.findFirst({ where: eq(conversations.id, copy!.conversationId) });
    expect(conv?.userId).toBe(colega.id);
    expect(await getDb().select().from(messageSources).where(eq(messageSources.messageId, copy!.id))).toHaveLength(1);
    // Cópias não entram no índice (sem duplicar a lista da equipe).
    expect(await getDb().select().from(answerIndex)).toHaveLength(1);

    // "Perguntar de novo à IA": nova resposta, que passa a ser a reaproveitada.
    const fresh = await consult(colega.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope, force: true });
    expect(llm.calls.answer).toBe(2);
    expect(fresh.end!.reused).toBeUndefined();
    const third = await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope });
    expect(third.end!.text).toBe(fresh.end!.text);
  });

  it("escopo diferente ou biblioteca alterada: chama a IA de novo", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const q = "A Seguradora Alfa cobre alagamento?";
    await consult(admin.id, { question: q, lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" });
    await consult(admin.id, { question: q, lineId: lib.lineId, insurerIds: [lib.insurers.alfa, lib.insurers.beta], mode: "comparar" });
    await consult(admin.id, { question: q, lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma", includeHistorical: true });
    expect(llm.calls.answer).toBe(3);

    // A versão da Alfa vira histórico: a impressão digital muda e a resposta antiga não é reaproveitada.
    await getDb().update(documentVersions).set({ validityStatus: "historico" }).where(eq(documentVersions.id, lib.versions.alfa));
    await getDb().update(documentVersions).set({ validityStatus: "vigente" }).where(eq(documentVersions.id, lib.versions.alfa));
    const before = llm.calls.answer;
    await consult(admin.id, { question: q, lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" });
    // Mesma situação final (vigente) → mesma impressão → reaproveita.
    expect(llm.calls.answer).toBe(before);
    await getDb().update(documentVersions).set({ validFrom: "2026-01-01" }).where(eq(documentVersions.id, lib.versions.alfa));
    await consult(admin.id, { question: q, lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" });
    expect(llm.calls.answer).toBe(before + 1);
  });

  it("pergunta parecida: sugere a resposta anterior antes de chamar a IA; 'perguntar mesmo assim' chama", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const scope = { lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" as const };
    const first = await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope });
    const convsBefore = (await getDb().select().from(conversations)).length;

    const similar = await consult(admin.id, { question: "A seguradora Alfa tem cobertura para alagamento?", ...scope });
    expect(similar.end).toBeUndefined();
    expect(similar.suggestions?.items).toEqual([expect.objectContaining({ messageId: first.end!.messageId, question: "A Seguradora Alfa cobre alagamento?" })]);
    expect(llm.calls.answer).toBe(1);
    expect((await getDb().select().from(conversations)).length).toBe(convsBefore);

    // Pergunta de outro assunto no mesmo escopo: sem sugestão.
    const other = await consult(admin.id, { question: "Quais são os riscos excluídos de danos elétricos?", ...scope });
    expect(other.suggestions).toBeUndefined();
    expect(llm.calls.answer).toBe(2);

    const forced = await consult(admin.id, { question: "A seguradora Alfa tem cobertura para alagamento?", ...scope, force: true });
    expect(forced.end).toMatchObject({ status: "concluida" });
    expect(llm.calls.answer).toBe(3);
  });

  it("homologação nunca reaproveita nem é reaproveitada; respostas sem fonte não entram", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const scope = { lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" as const };
    await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope }, { answerModel: "claude-sonnet-5-5" });
    expect(await getDb().select().from(answerIndex)).toHaveLength(0);
    await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope });
    await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope }, { answerModel: "claude-sonnet-5-5" });
    expect(llm.calls.answer).toBe(3);

    // Sem trechos (outro ramo): não chama a IA e não entra no índice.
    await consult(admin.id, { question: "Qual a cobertura para aeronaves?", lineId: lib.otherLineId });
    expect(await getDb().select().from(answerIndex)).toHaveLength(1);
  });

  it("quem atingiu o limite diário ainda pode reaproveitar (não há custo)", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    await getDb().insert(systemSettings).values({ key: "ai", value: { dailyQueriesPerUser: 1 } });
    const scope = { lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" as const };
    await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope });
    const reused = await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", ...scope });
    expect(reused.end?.reused).toBeDefined();
  });

  it("lista da equipe sem o nome de quem perguntou; 'usar esta resposta' só se a biblioteca não mudou", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const colega = await createActiveUser(admin, { role: "funcionario", email: "colega@paluama.com.br" });
    const first = await consult(admin.id, { question: "A Seguradora Alfa cobre alagamento?", lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" });
    const actor = { id: colega.id, role: "funcionario" };

    const rows = await listTeamAnswers(actor, { lineId: lib.lineId, insurerId: lib.insurers.alfa, busca: "alagamento" });
    expect(rows).toEqual([expect.objectContaining({ messageId: first.end!.messageId, question: "A Seguradora Alfa cobre alagamento?", insurers: ["Seguradora Alfa"], mode: "Uma seguradora" })]);
    expect(JSON.stringify(rows)).not.toContain(admin.id);
    expect(await listTeamAnswers(actor, { insurerId: lib.insurers.beta })).toEqual([]);
    expect(await listTeamAnswers(actor, { busca: "franquia" })).toEqual([]);

    const detail = await getTeamAnswer(first.end!.messageId, actor);
    expect(detail).toMatchObject({ upToDate: true, question: "A Seguradora Alfa cobre alagamento?" });
    expect(detail).not.toHaveProperty("ownerId");

    const used = await reuseTeamAnswer(first.end!.messageId, actor);
    expect(used).toHaveProperty("messageId");
    await getDb().update(documentVersions).set({ validUntil: "2030-12-31" }).where(eq(documentVersions.id, lib.versions.alfa));
    expect((await getTeamAnswer(first.end!.messageId, actor))?.upToDate).toBe(false);
    expect(await reuseTeamAnswer(first.end!.messageId, actor)).toEqual({ error: expect.stringContaining("A biblioteca mudou") });

    // Consulta que não entrou no índice (ex.: erro, sem fonte) não aparece para a equipe.
    const [personal] = await getDb().select().from(messages).where(eq(messages.role, "user"));
    expect(await getTeamAnswer(personal.id, actor)).toBeNull();
  });
});
