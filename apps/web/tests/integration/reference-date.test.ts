import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { documentVersions, getDb } from "@paluama/db";
import { processVersion } from "@paluama/core/processing";
import { embedMissingChunks } from "@paluama/core/embeddings";
import { runConsult, type ConsultEvent } from "@/lib/server/ai/consult";
import { setLlmForTests, type AnswerRequest } from "@/lib/server/ai/llm";
import { hybridSearch } from "@/lib/server/ai/search";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import { addVersion, approveVersion, createDocumentWithFile } from "@/lib/server/library/documents";
import { seedAdmin } from "../helpers";
import { fixtureFile } from "../library-fixtures";

/** Um documento com duas versões: a antiga (desde 01/01/2025) e a nova (desde 15/11/2026). */
async function twoVersions() {
  const admin = await seedAdmin();
  const lineId = await saveLine({ name: "Auto" }, admin);
  const insurerId = await saveInsurer({ name: "Seguradora Ômega" }, admin);
  const { documentId, versionId: oldId } = await createDocumentWithFile(
    { insurerId, lineId, documentType: "condicoes_gerais", title: "CG Auto" },
    { versionLabel: "01/2025" },
    await fixtureFile("digital.pdf"),
    admin,
  );
  await processVersion(oldId);
  await embedMissingChunks(oldId);
  await approveVersion(oldId, { validityStatus: "vigente", validFrom: "2025-01-01" }, admin);

  const { versionId: newId } = await addVersion(documentId, { versionLabel: "11/2026" }, await fixtureFile("digitalizado.pdf"), admin);
  await processVersion(newId);
  await embedMissingChunks(newId);
  await approveVersion(newId, { validityStatus: "vigente", validFrom: "2026-11-15", markPreviousHistorical: true }, admin);
  return { admin, lineId, insurerId, oldId, newId };
}

const versionsOf = (chunks: Array<{ versionId: string }>) => [...new Set(chunks.map((c) => c.versionId))];

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "chave-falsa-de-teste";
});
afterEach(() => {
  process.env.ANTHROPIC_API_KEY = "";
  setLlmForTests(undefined);
});

describe("pesquisa pela data da contratação", () => {
  it("ao aprovar a versão nova, a antiga vira histórico e a vigência dela termina na véspera", async () => {
    const { oldId } = await twoVersions();
    const old = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, oldId) });
    expect(old).toMatchObject({ validityStatus: "historico", validFrom: "2025-01-01", validUntil: "2026-11-14" });
  });

  it("usa só a versão vigente na data informada; sem data, só a atual", async () => {
    const { lineId, oldId, newId } = await twoVersions();
    const base = { lineId, insurerIds: [], productId: null, mode: "todas" as const, includeHistorical: false };
    const q = "cobertura de alagamento";

    const past = await hybridSearch({ question: q, filters: { ...base, referenceDate: "2025-06-10" } });
    expect(versionsOf(past.chunks)).toEqual([oldId]);
    expect(past.insurersWithoutVersionOnDate).toEqual([]);

    const eve = await hybridSearch({ question: q, filters: { ...base, referenceDate: "2026-11-14" } });
    expect(versionsOf(eve.chunks)).toEqual([oldId]);

    const now = await hybridSearch({ question: q, filters: { ...base, referenceDate: "2026-11-15" } });
    expect(versionsOf(now.chunks)).toEqual([newId]);

    const current = await hybridSearch({ question: q, filters: base });
    expect(versionsOf(current.chunks)).toEqual([newId]);
  });

  it("data sem versão na biblioteca: avisa e não responde com outra versão", async () => {
    const { admin, lineId } = await twoVersions();
    let called = false;
    setLlmForTests({
      analyze: async (_q, ctx) => ({ analysis: { seguradorasMencionadas: [], termosTecnicos: [], pedeComparacao: false }, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, model: ctx.model } }),
      answer: async () => {
        called = true;
        throw new Error("não deveria responder");
      },
    });
    const events: ConsultEvent[] = [];
    await runConsult(admin, { question: "Cobre alagamento?", lineId, referenceDate: "2020-05-01" }, (e) => events.push(e));
    const end = events.find((e) => e.type === "fim") as Extract<ConsultEvent, { type: "fim" }>;
    expect(called).toBe(false);
    expect(end.status).toBe("sem_evidencia");
    expect(end.text).toContain("Não há na biblioteca versão aprovada vigente em 01/05/2020");
    expect(end.warnings.join(" ")).toContain("Sem versão vigente em 01/05/2020 na biblioteca: Seguradora Ômega");
  });

  it("a IA recebe a data de referência e os trechos marcados como vigentes naquela data", async () => {
    const { admin, lineId } = await twoVersions();
    const calls: AnswerRequest[] = [];
    setLlmForTests({
      analyze: async (_q, ctx) => ({ analysis: { seguradorasMencionadas: [], termosTecnicos: [], pedeComparacao: false }, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, model: ctx.model } }),
      answer: async (req) => {
        calls.push(req);
        return { text: "Pela versão 01/2025, há cobertura [T1].", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, model: req.model } };
      },
    });
    const events: ConsultEvent[] = [];
    await runConsult(admin, { question: "Cobre alagamento?", lineId, referenceDate: "2025-06-10" }, (e) => events.push(e));
    expect(calls[0].user).toContain("Data de referência (contratação/renovação da apólice): 10/06/2025");
    expect(calls[0].user).toContain('vigencia="Vigente em 10/06/2025"');
    expect(calls[0].user).toContain('vigencia_periodo="01/01/2025 a 14/11/2026"');
    expect(calls[0].system).toMatch(/Data de referência/);
    const end = events.find((e) => e.type === "fim") as Extract<ConsultEvent, { type: "fim" }>;
    expect(end.warnings[0]).toBe("Pesquisa nas versões vigentes em 10/06/2025 (data da contratação/renovação informada).");
  });

  it("vigência não confirmada pelo gestor não é apresentada como vigente, e o funcionário é avisado", async () => {
    const admin = await seedAdmin();
    const lineId = await saveLine({ name: "Auto" }, admin);
    const insurerId = await saveInsurer({ name: "Seguradora Ômega" }, admin);
    const { versionId } = await createDocumentWithFile(
      { insurerId, lineId, documentType: "condicoes_gerais", title: "CG Auto" },
      { versionLabel: "1.0" },
      await fixtureFile("digital.pdf"),
      admin,
    );
    await processVersion(versionId);
    await embedMissingChunks(versionId);
    await approveVersion(versionId, { validityStatus: "nao_confirmada", validFrom: "2025-01-01" }, admin);
    const calls: AnswerRequest[] = [];
    setLlmForTests({
      analyze: async (_q, ctx) => ({ analysis: { seguradorasMencionadas: [], termosTecnicos: [], pedeComparacao: false }, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, model: ctx.model } }),
      answer: async (req) => {
        calls.push(req);
        return { text: "Há cobertura [T1].", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, durationMs: 1, model: req.model } };
      },
    });
    const events: ConsultEvent[] = [];
    await runConsult(admin, { question: "Cobre alagamento?", lineId, referenceDate: "2025-06-10" }, (e) => events.push(e));
    expect(calls[0].user).not.toContain('vigencia="Vigente em');
    expect(calls[0].user).toContain("NÃO foi confirmada pelo gestor");
    const end = events.find((e) => e.type === "fim") as Extract<ConsultEvent, { type: "fim" }>;
    expect(end.warnings.join(" ")).toContain("Vigência não confirmada pelo gestor (o período informado inclui 10/06/2025): Seguradora Ômega — CG Auto (1.0)");
  });

  it("aprovação recusa fim de vigência anterior ao início já salvo", async () => {
    const admin = await seedAdmin();
    const lineId = await saveLine({ name: "Auto" }, admin);
    const insurerId = await saveInsurer({ name: "Seguradora Ômega" }, admin);
    const { versionId } = await createDocumentWithFile(
      { insurerId, lineId, documentType: "condicoes_gerais", title: "CG Auto" },
      { versionLabel: "1.0", validFrom: "2026-01-01" },
      await fixtureFile("digital.pdf"),
      admin,
    );
    await processVersion(versionId);
    await expect(approveVersion(versionId, { validityStatus: "vigente", validUntil: "2025-12-31" }, admin)).rejects.toThrow("O início da vigência deve ser anterior ao fim.");
  });

  it("versões sem data de início não entram na pesquisa por data, com aviso", async () => {
    const admin = await seedAdmin();
    const lineId = await saveLine({ name: "Auto" }, admin);
    const insurerId = await saveInsurer({ name: "Seguradora Ômega" }, admin);
    const { versionId } = await createDocumentWithFile(
      { insurerId, lineId, documentType: "condicoes_gerais", title: "CG Auto" },
      { versionLabel: "1.0" },
      await fixtureFile("digital.pdf"),
      admin,
    );
    await processVersion(versionId);
    await approveVersion(versionId, { validityStatus: "vigente" }, admin);
    const r = await hybridSearch({ question: "alagamento", filters: { lineId, insurerIds: [], productId: null, mode: "todas", includeHistorical: false, referenceDate: "2025-06-10" } });
    expect(r.chunks).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/1 versão\(ões\) aprovada\(s\).*não têm data de início/);
  });

  it("recusa data inválida", async () => {
    const admin = await seedAdmin();
    const lineId = await saveLine({ name: "Auto" }, admin);
    await expect(runConsult(admin, { question: "Cobre alagamento?", lineId, referenceDate: "2025-02-30" }, () => {})).rejects.toThrow("Data da contratação inválida.");
  });
});
