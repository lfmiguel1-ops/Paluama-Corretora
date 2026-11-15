import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emailDeliveryLogs, getDb } from "@paluama/db";
import { runConsult, type ConsultEvent } from "@/lib/server/ai/consult";
import { setLlmForTests, type LlmGateway } from "@/lib/server/ai/llm";
import { emailAnswer, getOwnAnswer, getSharedAnswer, listHistory, revokeShare, shareAnswer } from "@/lib/server/answers";
import { setEmailSinkForTests } from "@/lib/server/email";
import { answerAsPlainText } from "@/lib/shared/answer-format";
import { createActiveUser, seedAdmin } from "../helpers";
import { seedLibrary } from "../library-fixtures";
import { sentEmails } from "../setup";

const fake: LlmGateway = {
  async analyze(_q, ctx) {
    return {
      analysis: { seguradorasMencionadas: [], termosTecnicos: ["alagamento"], pedeComparacao: false },
      usage: { model: ctx.model, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1 },
    };
  },
  async answer(req, onText) {
    const text = "**Resposta direta** Há cobertura para alagamento como cobertura adicional [T1].\n\n| Seguradora | Cobertura |\n|---|---|\n| Alfa | Adicional [T1] |\n\n<script>alert(1)</script>";
    onText(text);
    return { text, stopReason: "end_turn", usage: { model: req.model, inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1 } };
  },
};

async function makeAnswer() {
  const admin = await seedAdmin();
  const lib = await seedLibrary(admin);
  const owner = await createActiveUser(admin, { name: "Bruno Consultor", role: "funcionario" });
  const events: ConsultEvent[] = [];
  await runConsult({ id: owner.id, role: "funcionario" }, { question: "A Alfa cobre alagamento?", lineId: lib.lineId, insurerIds: [lib.insurers.alfa], mode: "uma" }, (e) => events.push(e));
  const end = events.find((e) => e.type === "fim") as Extract<ConsultEvent, { type: "fim" }>;
  const other = await createActiveUser(admin, { name: "Carla Colega", role: "funcionario" });
  sentEmails.length = 0;
  return { admin, owner: { id: owner.id, role: "funcionario", name: owner.name }, other: { id: other.id, role: "funcionario", name: other.name }, messageId: end.messageId };
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "chave-falsa-de-teste";
  setLlmForTests(fake);
});
afterEach(() => {
  process.env.ANTHROPIC_API_KEY = "";
  setLlmForTests(undefined);
});

describe("histórico e acesso às respostas", () => {
  it("cada funcionário vê só as próprias consultas", async () => {
    const { owner, other, messageId } = await makeAnswer();
    expect((await getOwnAnswer(messageId, owner))?.question).toBe("A Alfa cobre alagamento?");
    expect(await getOwnAnswer(messageId, other)).toBeNull();
    const history = await listHistory(owner.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ messageId, status: "concluida", lineName: "Empresarial" });
    expect(await listHistory(other.id)).toHaveLength(0);
    expect(await listHistory(owner.id, "alagamento")).toHaveLength(1);
    expect(await listHistory(owner.id, "franquia")).toHaveLength(0);
  });

  it("texto para copiar traz pergunta, resposta, fontes completas e o aviso de IA", async () => {
    const { owner, messageId } = await makeAnswer();
    const answer = (await getOwnAnswer(messageId, owner))!;
    const text = answerAsPlainText(answer);
    expect(text).toContain("Pergunta: A Alfa cobre alagamento?");
    expect(text).toMatch(/\[T1\] Seguradora Alfa — Condições gerais: Condições Gerais alfa \(versão 1\.0, Vigente\) — pág\. 2 do PDF \(impressa: 4\)/);
    expect(text).toContain("3.2 Alagamento");
    expect(text).toContain("Conteúdo gerado por IA");
  });
});

describe("link interno", () => {
  it("colega logado abre pelo link; autor pode desativar", async () => {
    const { owner, other, messageId } = await makeAnswer();
    const shareId = await shareAnswer(messageId, owner);
    expect(await shareAnswer(messageId, owner)).toBe(shareId); // reaproveita o link ativo
    const seen = await getSharedAnswer(shareId, other);
    expect(seen).toMatchObject({ messageId, sharedBy: "Bruno Consultor" });
    await expect(revokeShare(shareId, other)).rejects.toThrow(/não encontrado/);
    await revokeShare(shareId, owner);
    expect(await getSharedAnswer(shareId, other)).toBeNull();
  });

  it("só o autor compartilha a própria resposta", async () => {
    const { other, messageId } = await makeAnswer();
    await expect(shareAnswer(messageId, other)).rejects.toThrow(/não encontrada/);
  });
});

describe("envio por e-mail", () => {
  it("envia com fontes, aviso e mensagem do remetente; HTML do texto é neutralizado; envio registrado", async () => {
    const { owner, messageId } = await makeAnswer();
    const r = await emailAnswer(messageId, { recipients: "cliente@empresa.com.br; Gerente@Paluama.com.br", subject: "Cobertura de alagamento", note: "Segue a análise." }, owner);
    expect(r.sentTo).toEqual(["cliente@empresa.com.br", "gerente@paluama.com.br"]);
    expect(sentEmails).toHaveLength(2);
    const mail = sentEmails[0];
    expect(mail.subject).toBe("Cobertura de alagamento");
    expect(mail.html).toContain("Segue a análise.");
    expect(mail.html).toContain("<table");
    expect(mail.html).toContain("Seguradora Alfa");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("Conteúdo gerado por IA");
    expect(mail.text).toContain("Enviado por Bruno Consultor");
    const logs = await getDb().select().from(emailDeliveryLogs).where(eq(emailDeliveryLogs.messageId, messageId));
    expect(logs[0]).toMatchObject({ status: "enviado", subject: "Cobertura de alagamento" });
  });

  it("valida destinatários e só o autor envia", async () => {
    const { owner, other, messageId } = await makeAnswer();
    await expect(emailAnswer(messageId, { recipients: "nao-e-email", subject: "Assunto" }, owner)).rejects.toThrow(/inválido/);
    await expect(emailAnswer(messageId, { recipients: "a@x.com,b@x.com,c@x.com,d@x.com,e@x.com,f@x.com", subject: "Assunto" }, owner)).rejects.toThrow(/No máximo 5/);
    await expect(emailAnswer(messageId, { recipients: "a@x.com", subject: "Assunto" }, other)).rejects.toThrow(/não encontrada/);
  });

  it("falha de envio é registrada e explicada", async () => {
    const { owner, messageId } = await makeAnswer();
    setEmailSinkForTests(() => {
      throw new Error("SMTP indisponível");
    });
    await expect(emailAnswer(messageId, { recipients: "a@x.com", subject: "Assunto" }, owner)).rejects.toThrow(/Não foi possível enviar/);
    const [log] = await getDb().select().from(emailDeliveryLogs);
    expect(log).toMatchObject({ status: "falhou", error: "SMTP indisponível" });
  });
});
