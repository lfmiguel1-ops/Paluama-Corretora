import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { UsageRecord } from "./settings";

/**
 * Acesso à API do Claude atrás de uma interface simples. Os testes automáticos trocam esta
 * implementação por uma simulada (nenhum teste chama a API de verdade).
 */

export const queryAnalysisSchema = z.object({
  seguradorasMencionadas: z.array(z.string()).describe("Nomes de seguradoras citadas na pergunta, como escritos"),
  termosTecnicos: z
    .array(z.string())
    .describe("Até 8 termos técnicos do mercado segurador, em português, úteis para buscar nas condições gerais"),
  pedeComparacao: z.boolean().describe("A pergunta pede comparação entre seguradoras?"),
});
export type QueryAnalysis = z.infer<typeof queryAnalysisSchema>;

export interface AnswerRequest {
  model: string;
  effort: "low" | "medium" | "high";
  system: string;
  user: string;
}

export interface AnswerResult {
  text: string;
  stopReason: string | null;
  usage: UsageRecord;
}

/** A resposta falhou no meio; traz o consumo já feito (quando conhecido) para ser registrado no custo. */
export class AnswerInterruptedError extends Error {
  constructor(
    readonly original: unknown,
    readonly usage: UsageRecord | null,
  ) {
    super(String((original as Error)?.message ?? original));
    this.name = "AnswerInterruptedError";
  }
}

export interface LlmGateway {
  analyze(question: string, context: { lineName: string; model: string }): Promise<{ analysis: QueryAnalysis; usage: UsageRecord }>;
  answer(request: AnswerRequest, onText: (delta: string) => void, signal?: AbortSignal): Promise<AnswerResult>;
}

const ANALYSIS_SYSTEM = `Você analisa perguntas de funcionários de uma corretora de seguros sobre condições contratuais.
Extraia as seguradoras citadas e sugira termos técnicos usados em condições gerais brasileiras que ajudem
a localizar os trechos relevantes (ex.: para "enchente": alagamento, inundação, danos por água).
Os termos servem apenas para a busca; não são equivalentes jurídicos. Não responda à pergunta.`;

function usageOf(model: string, u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }, started: number): UsageRecord {
  return {
    model,
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    durationMs: Date.now() - started,
  };
}

class AnthropicGateway implements LlmGateway {
  // A chave vem de ANTHROPIC_API_KEY (variável de ambiente do servidor), nunca do código.
  private client = new Anthropic({ maxRetries: 2, timeout: 10 * 60 * 1000 });

  async analyze(question: string, context: { lineName: string; model: string }) {
    const started = Date.now();
    const response = await this.client.messages.parse({
      model: context.model,
      max_tokens: 2000,
      system: ANALYSIS_SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(queryAnalysisSchema) },
      messages: [{ role: "user", content: `Ramo: ${context.lineName}\nPergunta: ${question}` }],
    });
    const analysis = response.parsed_output ?? { seguradorasMencionadas: [], termosTecnicos: [], pedeComparacao: false };
    return { analysis, usage: usageOf(response.model, response.usage, started) };
  }

  async answer(request: AnswerRequest, onText: (delta: string) => void, signal?: AbortSignal): Promise<AnswerResult> {
    const started = Date.now();
    const stream = this.client.beta.messages.stream(
      {
        model: request.model,
        max_tokens: 16000,
        // Se o modelo principal recusar por política, a própria API tenta um modelo alternativo.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: request.effort },
        system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: request.user }],
      },
      { signal },
    );
    let message;
    try {
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") onText(event.delta.text);
      }
      message = await stream.finalMessage();
    } catch (error) {
      // Mesmo interrompida, a chamada pode ter consumido tokens: devolve o consumo parcial para o registro de custo.
      const partial = stream.currentMessage;
      throw new AnswerInterruptedError(error, partial ? usageOf(partial.model, partial.usage, started) : null);
    }
    const text = message.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("");
    return { text, stopReason: message.stop_reason, usage: usageOf(message.model, message.usage, started) };
  }
}

const globalForLlm = globalThis as unknown as { __paluamaLlm?: LlmGateway };

export function getLlm(): LlmGateway {
  globalForLlm.__paluamaLlm ??= new AnthropicGateway();
  return globalForLlm.__paluamaLlm;
}

/** Somente para testes automatizados. */
export function setLlmForTests(gateway: LlmGateway | undefined) {
  globalForLlm.__paluamaLlm = gateway;
}

export { Anthropic };
