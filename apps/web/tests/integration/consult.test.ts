import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aiUsageLogs, getDb, messages, messageSources, systemSettings } from "@paluama/db";
import { runConsult, ConsultError, type ConsultEvent } from "@/lib/server/ai/consult";
import { AnswerInterruptedError, setLlmForTests, type AnswerRequest, type LlmGateway } from "@/lib/server/ai/llm";
import { seedAdmin } from "../helpers";
import { seedLibrary } from "../library-fixtures";

/** Claude simulado: devolve uma resposta pré-definida e guarda o que recebeu. */
function fakeLlm(answerText: (req: AnswerRequest) => string, opts: { stopReason?: string; mentioned?: string[] } = {}) {
  const calls: { analyze: string[]; answer: AnswerRequest[] } = { analyze: [], answer: [] };
  const usage = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 5 };
  const gateway: LlmGateway = {
    async analyze(question, ctx) {
      calls.analyze.push(question);
      return {
        analysis: { seguradorasMencionadas: opts.mentioned ?? [], termosTecnicos: ["alagamento", "inundação"], pedeComparacao: false },
        usage: { ...usage, model: ctx.model },
      };
    },
    async answer(req, onText) {
      calls.answer.push(req);
      const text = answerText(req);
      for (const part of text.match(/.{1,20}/gs) ?? []) onText(part);
      return { text, stopReason: opts.stopReason ?? "end_turn", usage: { ...usage, model: req.model } };
    },
  };
  return { gateway, calls };
}

async function consult(userId: string, input: Parameters<typeof runConsult>[1]) {
  const events: ConsultEvent[] = [];
  await runConsult({ id: userId, role: "funcionario" }, input, (e) => events.push(e));
  const end = events.find((e) => e.type === "fim");
  return { events, end: end as Extract<ConsultEvent, { type: "fim" }> };
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "chave-falsa-de-teste";
});
afterEach(() => {
  process.env.ANTHROPIC_API_KEY = "";
  setLlmForTests(undefined);
});

describe("consulta com IA", () => {
  it("responde em tempo real, valida as citações e grava fontes com página e seção", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const { gateway, calls } = fakeLlm(() => "**Resposta direta** Há cobertura adicional para alagamento [T1], mediante contratação [T1, T99].");
    setLlmForTests(gateway);

    const { events, end } = await consult(admin.id, {
      question: "A Seguradora Alfa cobre alagamento?",
      lineId: lib.lineId,
      insurerIds: [lib.insurers.alfa],
      mode: "uma",
    });

    expect(events.filter((e) => e.type === "texto").length).toBeGreaterThan(1);
    expect(end.status).toBe("concluida");
    // [T99] não foi enviado ao modelo: é removido e registrado.
    expect(end.text).toBe("**Resposta direta** Há cobertura adicional para alagamento [T1], mediante contratação [T1].");
    expect(end.warnings.join(" ")).toMatch(/referências.*removidas/);
    expect(end.sources).toHaveLength(1);
    expect(end.sources[0]).toMatchObject({ label: "T1", insurerName: "Seguradora Alfa", documentTitle: "Condições Gerais alfa", versionLabel: "1.0" });
    expect(end.sources[0].sectionTitle).toContain("3.2 Alagamento");

    const prompt = calls.answer[0];
    expect(prompt.model).toBe("claude-opus-5-5");
    expect(prompt.system).toMatch(/Diferencie EXCLUSÃO expressa de AUSÊNCIA DE PREVISÃO/);
    expect(prompt.user).toMatch(/<trecho id="T1" seguradora="Seguradora Alfa"/);
    expect(prompt.user).toMatch(/NÃO são equivalentes/);

    const saved = await getDb().select().from(messageSources).where(eq(messageSources.messageId, end.messageId));
    expect(saved[0]).toMatchObject({ citationLabel: "T1", pageStart: 2 });
    const usage = await getDb().select().from(aiUsageLogs);
    expect(usage.map((u) => u.operation).sort()).toEqual(["analise_pergunta", "resposta"]);
    expect(Number(usage.find((u) => u.operation === "resposta")!.costUsd)).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6, 6);
  });

  it("sem trechos relevantes não chama a IA e diz que não identificou", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const { gateway, calls } = fakeLlm(() => "não deveria ser chamado");
    setLlmForTests(gateway);
    const { end } = await consult(admin.id, { question: "Qual a cobertura para aeronaves?", lineId: lib.otherLineId });
    expect(end.status).toBe("sem_evidencia");
    expect(end.text).toMatch(/Não identificado na documentação consultada/);
    expect(calls.answer).toHaveLength(0);
  });

  it("resposta sem nenhuma citação é sinalizada", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    setLlmForTests(fakeLlm(() => "Sim, cobre tudo.").gateway);
    const { end } = await consult(admin.id, { question: "Cobre alagamento?", lineId: lib.lineId, insurerIds: [lib.insurers.alfa] });
    expect(end.status).toBe("sem_evidencia");
    expect(end.warnings.join(" ")).toMatch(/não citou nenhuma fonte/);
  });

  it("seguradora citada na pergunta vira filtro quando nenhuma foi escolhida", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const { gateway, calls } = fakeLlm(() => "Ver [T1].", { mentioned: ["Beta"] });
    setLlmForTests(gateway);
    const { end } = await consult(admin.id, { question: "A Beta exclui desgaste natural?", lineId: lib.lineId });
    expect(calls.answer[0].user).not.toMatch(/Seguradora Alfa/);
    expect(end.sources[0].insurerName).toBe("Seguradora Beta");
  });

  it("recusa da IA vira mensagem clara", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    setLlmForTests(fakeLlm(() => "", { stopReason: "refusal" }).gateway);
    const { end } = await consult(admin.id, { question: "Cobre alagamento?", lineId: lib.lineId });
    expect(end.status).toBe("erro");
    expect(end.text).toMatch(/não conseguiu responder/);
  });

  it("sem chave da API configurada, mostra os trechos encontrados", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    process.env.ANTHROPIC_API_KEY = "";
    const { end } = await consult(admin.id, { question: "riscos excluídos", lineId: lib.lineId });
    expect(end.status).toBe("sem_ia");
    expect(end.sources.length).toBeGreaterThan(0);
  });

  it("respeita o limite diário por funcionário", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    await getDb().insert(systemSettings).values({ key: "ai", value: { dailyQueriesPerUser: 1 } });
    setLlmForTests(fakeLlm(() => "Ver [T1].").gateway);
    await consult(admin.id, { question: "Cobre alagamento?", lineId: lib.lineId });
    // "Perguntar de novo à IA" (force): a mesma pergunta sem reaproveitamento conta no limite.
    await expect(consult(admin.id, { question: "Cobre alagamento?", lineId: lib.lineId, force: true })).rejects.toBeInstanceOf(ConsultError);
    const saved = await getDb().select().from(messages).where(eq(messages.role, "assistant"));
    expect(saved).toHaveLength(1);
  });

  it("teto mensal: não começa a consulta que já passaria do teto (reserva o custo estimado)", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    // Gasto do mês: US$ 9,95. Teto: US$ 10. Sem histórico, a estimativa de uma consulta é US$ 0,10.
    await getDb().insert(systemSettings).values({ key: "ai", value: { monthlyBudgetUsd: 10 } });
    await getDb().insert(aiUsageLogs).values({ userId: admin.id, operation: "analise_pergunta", model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 1, costUsd: "9.95", durationMs: 1, status: "ok" });
    setLlmForTests(fakeLlm(() => "Ver [T1].").gateway);
    await expect(consult(admin.id, { question: "Cobre alagamento?", lineId: lib.lineId })).rejects.toThrow("limite mensal");
  });

  it("resposta interrompida no meio: registra o consumo parcial no custo, sem contar no limite diário", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const { gateway } = fakeLlm(() => "");
    gateway.answer = async (req, onText) => {
      onText("Texto parcial");
      throw new AnswerInterruptedError(new Error("conexão caiu"), { inputTokens: 5000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, model: req.model });
    };
    setLlmForTests(gateway);
    const { end } = await consult(admin.id, { question: "Cobre alagamento?", lineId: lib.lineId });
    expect(end.status).toBe("erro");
    expect(end.text).not.toContain("Texto parcial");
    const logs = await getDb().select().from(aiUsageLogs).where(eq(aiUsageLogs.operation, "resposta"));
    expect(logs).toMatchObject([{ status: "erro", inputTokens: 5000, outputTokens: 100 }]);
    expect(Number(logs[0].costUsd)).toBeGreaterThan(0);
  });
});
