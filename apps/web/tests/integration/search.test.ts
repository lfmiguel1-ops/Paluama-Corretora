import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { documentVersions, getDb, glossaryTerms } from "@paluama/db";
import { hybridSearch, reciprocalRankFusion } from "@/lib/server/ai/search";
import { seedAdmin } from "../helpers";
import { seedLibrary } from "../library-fixtures";

const filters = (lineId: string, extra: Partial<Parameters<typeof hybridSearch>[0]["filters"]> = {}) => ({
  lineId,
  insurerIds: [],
  productId: null,
  mode: "todas" as const,
  includeHistorical: false,
  ...extra,
});

describe("busca híbrida", () => {
  it("encontra o trecho certo por palavras e por significado, com página e seção", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const result = await hybridSearch({ question: "Quais riscos estão excluídos?", filters: filters(lib.lineId, { insurerIds: [lib.insurers.alfa], mode: "uma" }) });
    expect(result.warnings).toEqual([]);
    const top = result.chunks.slice(0, 3);
    expect(top.some((c) => c.sectionTitle === "CLÁUSULA 5 – RISCOS EXCLUÍDOS")).toBe(true);
    const exclusions = result.chunks.find((c) => c.sectionTitle === "CLÁUSULA 5 – RISCOS EXCLUÍDOS")!;
    expect(exclusions).toMatchObject({ insurerName: "Seguradora Alfa", pageStart: 2, printedPageStart: "4", validityStatus: "vigente" });
  });

  it("pergunta sem palavras em comum: os termos técnicos da análise da pergunta levam ao trecho certo", async () => {
    // O modelo gratuito sozinho não liga "enchente" a "alagamento"; por isso a busca é híbrida e
    // a análise da pergunta (Claude Haiku) sugere os termos técnicos usados nas condições gerais.
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const result = await hybridSearch({
      question: "a enchente que molhou o estoque tem proteção?",
      extraTerms: ["alagamento", "inundação"],
      filters: filters(lib.lineId, { insurerIds: [lib.insurers.alfa], mode: "uma" }),
    });
    expect(result.chunks[0].sectionTitle).toBe("CLÁUSULA 3 – COBERTURAS ADICIONAIS › 3.2 Alagamento e inundação");
  });

  it("em comparação, todas as seguradoras do ramo entram, e as sem documento são informadas", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    const all = await hybridSearch({ question: "cobertura de riscos excluídos", filters: filters(lib.lineId, { mode: "comparar" }) });
    expect(new Set(all.chunks.map((c) => c.insurerName))).toEqual(new Set(["Seguradora Alfa", "Seguradora Beta"]));
    const selected = await hybridSearch({
      question: "cobertura de riscos excluídos",
      filters: filters(lib.lineId, { mode: "comparar", insurerIds: [lib.insurers.alfa, lib.insurers.gama] }),
    });
    expect(selected.insurersWithoutDocuments).toEqual(["Seguradora Gama"]);
    expect(selected.chunks.every((c) => c.insurerName === "Seguradora Alfa")).toBe(true);
  });

  it("nunca usa documentos não aprovados, de outro ramo ou históricos (salvo pedido)", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    expect((await hybridSearch({ question: "riscos excluídos", filters: filters(lib.otherLineId) })).chunks).toHaveLength(0);

    await getDb().update(documentVersions).set({ approvalStatus: "rejeitado" }).where(eq(documentVersions.id, lib.versions.beta));
    await getDb().update(documentVersions).set({ validityStatus: "historico" }).where(eq(documentVersions.id, lib.versions.alfa));
    expect((await hybridSearch({ question: "riscos excluídos", filters: filters(lib.lineId) })).chunks).toHaveLength(0);
    const withHistory = await hybridSearch({ question: "riscos excluídos", filters: filters(lib.lineId, { includeHistorical: true }) });
    expect(withHistory.chunks.length).toBeGreaterThan(0);
    expect(withHistory.chunks.every((c) => c.versionId === lib.versions.alfa)).toBe(true);
  });

  it("glossário amplia a busca com termos relacionados", async () => {
    const admin = await seedAdmin();
    const lib = await seedLibrary(admin);
    await getDb().insert(glossaryTerms).values({ term: "enchente", relatedTerms: ["alagamento", "inundação"] });
    const result = await hybridSearch({ question: "Tem cobertura para enchente?", filters: filters(lib.lineId, { insurerIds: [lib.insurers.alfa], mode: "uma" }) });
    expect(result.expansionTerms).toEqual(expect.arrayContaining(["alagamento", "inundação"]));
    expect(result.chunks[0].sectionTitle).toContain("3.2 Alagamento e inundação");
  });

  it("RRF favorece quem aparece bem nas duas listas", () => {
    const scores = reciprocalRankFusion([["a", "b", "c"], ["c", "a", "d"]]);
    const order = [...scores.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => id);
    expect(order.slice(0, 2)).toEqual(["a", "c"]);
  });
});
