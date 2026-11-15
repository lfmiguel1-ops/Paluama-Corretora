import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLlmForTests, type LlmGateway } from "@/lib/server/ai/llm";
import { parseQuestions } from "@/lib/server/homologation/questions";
import { buildHtmlReport, buildResultCsv } from "@/lib/server/homologation/report";
import { runHomologation, summarize } from "@/lib/server/homologation/run";
import { seedAdmin } from "../helpers";
import { seedLibrary } from "../library-fixtures";

const SHEET = `pergunta;ramo;seguradoras;modo;resposta esperada;deve conter;documento esperado;sem resposta
A Seguradora Alfa cobre alagamento?;Empresarial;Seguradora Alfa;uma;Sim, como cobertura adicional;alagamento;Condições Gerais alfa;
Cobre <script>alert(1)</script>?;Empresarial;Seguradora Alfa;uma;;;;
Pergunta de ramo errado?;Náutico;;;;;;
Seguradora que não existe cobre?;Empresarial;Seguradora Zeta;;;;;`;

function fakeLlm(): LlmGateway {
  const usage = { inputTokens: 10_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 5 };
  return {
    async analyze(_q, ctx) {
      return { analysis: { seguradorasMencionadas: [], termosTecnicos: ["alagamento"], pedeComparacao: false }, usage: { ...usage, model: ctx.model } };
    },
    async answer(req, onText) {
      const text = "Há cobertura adicional para alagamento [T1].";
      onText(text);
      return { text, stopReason: "end_turn", usage: { ...usage, model: req.model } };
    },
  };
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "chave-falsa-de-teste";
});
afterEach(() => {
  process.env.ANTHROPIC_API_KEY = "";
  setLlmForTests(undefined);
});

describe("homologação", () => {
  it("com IA: roda a planilha, confere e calcula custo e tempo; nomes errados viram erro claro", async () => {
    const admin = await seedAdmin();
    await seedLibrary(admin);
    setLlmForTests(fakeLlm());
    const { rows, errors } = parseQuestions(SHEET);
    expect(errors).toEqual([]);

    const results = await runHomologation(rows, { user: admin, withAi: true, answerModel: "claude-sonnet-5-5" });
    expect(results[0]).toMatchObject({ status: "concluida", passed: true, model: "claude-sonnet-5-5" });
    expect(results[0].checks).toMatchObject({ documentOk: true, termsMissing: [] });
    // Sonnet: 10 mil tokens de entrada (US$ 2/milhão) + mil de saída (US$ 10/milhão), na análise e na resposta.
    expect(results[0].costUsd).toBeGreaterThan(0.02);
    expect(results[2]).toMatchObject({ status: "erro", error: 'Ramo "Náutico" não está cadastrado.' });
    expect(results[3]).toMatchObject({ status: "erro", error: "Seguradora(s) não cadastrada(s): Seguradora Zeta." });

    const summary = summarize(results);
    expect(summary).toMatchObject({ total: 4, executed: 4, errors: 2, documentHits: 1, documentChecked: 1 });

    const html = buildHtmlReport(results, summary, { startedAt: new Date(), withAi: true, model: "claude-sonnet-5-5", file: "perguntas.csv" });
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)");
    const csv = buildResultCsv(results);
    expect(csv).toContain("avaliacao_humana");
    expect(csv).toContain("Seguradora Alfa — Condições Gerais alfa v1.0");
  });

  it("sem IA: só a busca, sem custo, e mostra a posição do trecho certo", async () => {
    const admin = await seedAdmin();
    await seedLibrary(admin);
    const failing: LlmGateway = {
      analyze: () => Promise.reject(new Error("não deveria chamar a IA")),
      answer: () => Promise.reject(new Error("não deveria chamar a IA")),
    };
    setLlmForTests(failing);
    const { rows } = parseQuestions(SHEET);
    const results = await runHomologation(rows.slice(0, 1), { user: admin, withAi: false });
    expect(results[0]).toMatchObject({ status: "trechos", costUsd: 0, passed: true });
    expect(results[0].checks?.firstMatchRank).toBe(1);
  });

  it("com IA, recusa rodar se a chave não estiver configurada", async () => {
    const admin = await seedAdmin();
    process.env.ANTHROPIC_API_KEY = "";
    await expect(runHomologation([], { user: admin, withAi: true })).rejects.toThrow("ANTHROPIC_API_KEY");
  });
});
