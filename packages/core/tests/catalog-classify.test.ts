import { describe, expect, it } from "vitest";
import {
  classifyLine,
  currentLinkIds,
  datesIn,
  detectPageLine,
  isTooOld,
  linkDates,
  productNameFor,
  siteDomain,
  textMentionsInsurer,
  withStandardLines,
} from "../src/catalog-classify";

const lines = [
  { id: "res", name: "Residencial", keywords: [] },
  { id: "ver", name: "Veraneio", keywords: [] },
  { id: "auto", name: "Auto", keywords: [] },
  { id: "emp", name: "Empresarial", keywords: ["riscos nomeados"] },
];
const base = "https://www.portoseguro.com.br/content/dam/condicoes-gerais/residencial";
const u = (folder: string, name: string) => `${base}/${folder}/${name}.pdf`;

describe("datas no nome do arquivo", () => {
  it.each([
    ["1752091-CG-Resid-Habitual-julho-24", ["2024-07-01"]],
    ["CG-Res-Veraneio-Premium-nov-26", ["2026-11-01"]],
    ["CG-RESIDENCIAL-ESSENCIAL-agosto-15-2025", ["2025-08-15"]],
    ["CG-porto-seguro-resid-facil-15-02-25", ["2025-02-15"]],
    ["2021_cg28_1742669_Seguro_Residencia_Facil_28-12-2021", ["2021-12-28"]],
    ["CG-Residencial-01-12-2023-a-19-09-2024", ["2023-12-01", "2024-09-19"]],
    ["1742669-CGResid Facil-20out2023", ["2023-10-20"]],
    ["CG-Residencial-01DEZEMBRO23", ["2023-12-01"]],
    ["CG-Residencial-MAIO23", ["2023-05-01"]],
    ["cg-residencial-parcerias-nov-2026", ["2026-11-01"]],
    ["cg-residencial-sem-data", []],
    ["cg-empresarial-pme-2026-03-01", ["2026-03-01"]],
  ])("%s", (name, expected) => {
    expect(datesIn(name)).toEqual(expected);
  });

  it("período com início e fim", () => {
    expect(linkDates("", u("habitual", "CG-Residencial-01-12-2023-a-19-09-2024"))).toEqual({ from: "2023-12-01", until: "2024-09-19" });
    expect(linkDates("Condições gerais - março 2024", u("x", "arquivo"))).toEqual({ from: "2024-03-01", until: null });
  });

  it("mais de 5 anos é antigo", () => {
    const today = new Date("2026-12-21T12:00:00Z");
    expect(isTooOld("2021-12-20", today)).toBe(true);
    expect(isTooOld("2021-12-22", today)).toBe(false);
    expect(isTooOld(null, today)).toBe(false);
  });
});

describe("ramo", () => {
  it.each([
    [u("habitual", "1752091-CG-Resid-Habitual-julho-24"), "res"],
    [u("veraneio", "CG-Res-Veraneio-Premium-nov-26"), "ver"],
    [u("veraneio", "CG-Residencias-de-Veraneio-e-ou-Finais-de-Semana-15-02-25"), "ver"],
    [u("facil", "2021_cg28_1742669_Seguro_Residencia_Facil_28-12-2021"), "res"],
    [u("facil", "1742669-CGResid%20Facil-20out2023"), "res"],
    ["https://x.com.br/auto/cg-automovel-2025.pdf", "auto"],
    ["https://x.com.br/docs/cg-riscos-nomeados-2025.pdf", "emp"],
  ])("%s", (url, expected) => {
    expect(classifyLine("", url, lines)).toBe(expected);
  });

  it("palavra curta não casa dentro de outra; sem pista → null", () => {
    expect(classifyLine("", "https://x.com.br/docs/autorizacao-2025.pdf", lines)).toBeNull();
    expect(classifyLine("Manual", "https://x.com.br/docs/manual.pdf", lines)).toBeNull();
  });

  it("usa a pasta quando o nome não diz", () => {
    expect(classifyLine("", "https://x.com.br/veraneio/cg-premium-2025.pdf", lines)).toBe("ver");
  });
});

describe("produto", () => {
  it.each([
    [u("habitual", "1752091-CG-Resid-Habitual-julho-24"), "Habitual"],
    [u("veraneio", "CG-Res-Veraneio-Premium-nov-26"), "Premium"],
    [u("parcerias", "cg-residencial-parcerias-nov-2026"), "Parcerias"],
    [u("essencial", "CG-RESIDENCIAL-ESSENCIAL-agosto-15-2025"), "Essencial"],
    [u("facil", "CG-porto-seguro-resid-facil-15-02-25"), "Facil"],
    [u("facil", "1742669-CGResid%20Facil-20out2023"), "Facil"],
    [u("veraneio", "CG-Residencias-de-Veraneio-e-ou-Finais-de-Semana-15-02-25"), "Finais Semana"],
    [u("residencia", "CG-Residencial-01-12-2023-a-19-09-2024"), null],
  ])("%s", (url, expected) => {
    expect(productNameFor(url, "Porto Seguro", lines)).toBe(expected);
  });
});

describe("versão atual por produto", () => {
  it("escolhe a data mais recente de cada ramo + produto", () => {
    const ids = currentLinkIds([
      { id: "a", lineId: "res", productName: "Habitual", linkDate: "2024-07-01" },
      { id: "b", lineId: "res", productName: "habitual", linkDate: "2025-03-01" },
      { id: "c", lineId: "ver", productName: "Habitual", linkDate: "2023-01-01" },
      { id: "d", lineId: "res", productName: "Facil", linkDate: null },
      { id: "e", lineId: null, productName: "X", linkDate: "2026-01-01" },
    ]);
    expect([...ids].sort()).toEqual(["b", "c"]);
  });
});

describe("ramo da página, site e nome da seguradora", () => {
  const std = withStandardLines([]);
  const pdf = (name: string) => ({ text: "DOWNLOAD", url: `https://www.portoseguro.com.br/cg/${name}` });

  it("ramo pelo endereço da página ou pelo que mais aparece nos PDFs; ramo padrão tem id provisório", () => {
    expect(detectPageLine("https://www.portoseguro.com.br/seguro-residencial", [], std)).toBe("padrao:Residencial");
    expect(detectPageLine("https://x.com.br/condicoes", [pdf("cg-auto-a.pdf"), pdf("cg-auto-b.pdf"), pdf("cg-resid-c.pdf")], std)).toBe("padrao:Automóvel");
    expect(detectPageLine("https://x.com.br/condicoes", [pdf("cg-auto-a.pdf"), pdf("cg-resid-c.pdf")], std)).toBeNull(); // empate
    expect(detectPageLine("https://x.com.br/condicoes", [pdf("regulamento.pdf")], std)).toBeNull();
    // Ramo já cadastrado não é repetido como padrão (comparação sem acento).
    expect(withStandardLines([{ id: "1", name: "automovel", keywords: [] }]).filter((l) => l.name.toLowerCase().startsWith("autom"))).toHaveLength(1);
  });

  it("data só com mês e ano no nome do arquivo (Allianz)", () => {
    expect(linkDates("", "https://www.allianz.com.br/x/documento-auto-/Condicoes-Gerais-do-Seguro-Allianz%20Auto_01.2025.pdf")).toEqual({ from: "2025-01-01", until: null });
  });

  it("site de um endereço", () => {
    expect(siteDomain("https://www.portoseguro.com.br/x")).toBe("portoseguro.com.br");
    expect(siteDomain("https://docs.allianz.com.br/a.pdf")).toBe("allianz.com.br");
    expect(siteDomain("https://cdn.example.com/a.pdf")).toBe("example.com");
    expect(siteDomain("http://127.0.0.1:8080/a")).toBe("127.0.0.1");
    expect(siteDomain("não é endereço")).toBeNull();
  });

  it("o texto menciona a seguradora (sem as palavras genéricas)", () => {
    expect(textMentionsInsurer("PORTO SEGURO COMPANHIA DE SEGUROS GERAIS", "Porto Seguro")).toBe(true);
    expect(textMentionsInsurer("Allianz Seguros S.A.", "Porto Seguro")).toBe(false);
    expect(textMentionsInsurer("Condições gerais do seguro", "Seguradora Alfa")).toBe(false);
    expect(textMentionsInsurer("Tokio Marine Seguradora", "Tokio Marine")).toBe(true);
  });
});
