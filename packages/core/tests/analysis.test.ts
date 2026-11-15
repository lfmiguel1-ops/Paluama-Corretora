import { describe, expect, it } from "vitest";
import {
  analyzePage,
  buildChunks,
  detectHeading,
  detectSubitem,
  findPrintedPageLabel,
  needsOcr,
  parseTesseractTsv,
  summarizeQuality,
} from "../src/processing/index";

describe("detecção de cláusulas e seções", () => {
  it.each([
    "CLÁUSULA 5 – RISCOS EXCLUÍDOS",
    "Cláusula 12ª - Franquias",
    "CAPÍTULO III",
    "3.1 DANOS ELÉTRICOS",
    "RISCOS EXCLUÍDOS",
    "ANEXO I",
  ])("reconhece %s", (line) => expect(detectHeading(line)).not.toBeNull());

  it.each([
    "O presente seguro garante ao Segurado o pagamento de indenização.",
    "R$ 1.000,00",
    "12",
    "SIM",
  ])("não confunde texto comum com título: %s", (line) => expect(detectHeading(line)).toBeNull());
});

describe("número impresso da página", () => {
  it.each([
    ["texto\n\nPágina 12", "12"],
    ["texto\n12 de 40", "12"],
    ["7/30\ntexto do documento aqui", "7"],
    ["texto sem numeração", null],
  ])("%j → %s", (text, expected) => expect(findPrintedPageLabel(text)).toBe(expected));
});

describe("qualidade por página", () => {
  it("página quase vazia precisa de OCR e é sinalizada", () => {
    expect(needsOcr("  12  ")).toBe(true);
    expect(analyzePage({ text: "  12 ", method: "ocr", ocrConfidence: 90 }).flags).toContain("pagina_vazia");
  });
  it("OCR fraco com valores em R$ ou % é sinalizado para conferência", () => {
    const text = "Franquia de R$ 1.000,00 ou 10% dos prejuízos, o que for maior, aplicada por evento.";
    const a = analyzePage({ text, method: "ocr", ocrConfidence: 62 });
    expect(a.flags).toEqual(expect.arrayContaining(["ocr_baixa_confianca", "valores_baixa_confianca"]));
  });
  it("OCR muito ruim é crítico", () => {
    const a = analyzePage({ text: "Texto qualquer reconhecido com muita dificuldade nesta página.", method: "ocr", ocrConfidence: 40 });
    expect(a.flags).toContain("ocr_critico");
  });
  it("detecta tabela pelo alinhamento em colunas", () => {
    const table = [
      "Cobertura          Franquia        Limite",
      "Incêndio           R$ 1.000,00     100%",
      "Danos elétricos    10%             R$ 50.000,00",
      "Alagamento         R$ 5.000,00     R$ 200.000,00",
    ].join("\n");
    expect(analyzePage({ text: table, method: "texto_digital", ocrConfidence: null }).flags).toContain("possivel_tabela");
  });
});

describe("leitura do OCR (Tesseract TSV)", () => {
  it("monta o texto por linha e calcula a confiança média", () => {
    const header = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
    const row = (b: number, l: number, w: number, conf: number, text: string) =>
      `5\t1\t${b}\t1\t${l}\t${w}\t0\t0\t0\t0\t${conf}\t${text}`;
    const tsv = [header, row(1, 1, 1, 90, "Cláusula"), row(1, 1, 2, 80, "5"), row(1, 2, 1, 70, "Riscos"), "4\t1\t1\t1\t1\t0\t0\t0\t0\t0\t-1\t"].join("\n");
    expect(parseTesseractTsv(tsv)).toEqual({ text: "Cláusula 5\nRiscos", confidence: 80 });
  });
});

describe("trechos", () => {
  const long = (n: number) => Array.from({ length: n }, (_, i) => `palavra${i}`).join(" ");
  it("não mistura seções e guarda as páginas de origem", () => {
    const { chunks, sectionCount } = buildChunks([
      { pageNumber: 1, text: `CLÁUSULA 1 – OBJETO\n\n${long(100)}` },
      { pageNumber: 2, text: `${long(50)}\n\nCLÁUSULA 2 – COBERTURA\n\n${long(80)}` },
    ]);
    expect(sectionCount).toBe(2);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ sectionTitle: "CLÁUSULA 1 – OBJETO", pageStart: 1, pageEnd: 2 });
    expect(chunks[1]).toMatchObject({ sectionTitle: "CLÁUSULA 2 – COBERTURA", pageStart: 2, pageEnd: 2 });
    expect(chunks[1].content.startsWith("CLÁUSULA 2 – COBERTURA")).toBe(true);
  });
  it("subitens numerados viram subseções da cláusula", () => {
    const { chunks } = buildChunks([
      {
        pageNumber: 4,
        text: `CLÁUSULA 3 – COBERTURAS ADICIONAIS\n\n3.1 Danos elétricos: cobre danos a equipamentos.\n3.2 Alagamento e inundação: cobre danos por água de chuva.`,
      },
    ]);
    expect(chunks.map((c) => c.sectionTitle)).toEqual([
      "CLÁUSULA 3 – COBERTURAS ADICIONAIS › 3.1 Danos elétricos",
      "CLÁUSULA 3 – COBERTURAS ADICIONAIS › 3.2 Alagamento e inundação",
    ]);
    expect(detectSubitem("12.000,00 de franquia: valor")).toBeNull();
    expect(detectSubitem("Cláusula comum sem número: texto")).toBeNull();
  });

  it("junta título partido em duas linhas", () => {
    const { chunks } = buildChunks([{ pageNumber: 1, text: `CLÁUSULA 5\nRISCOS EXCLUÍDOS\n\n${long(30)}` }]);
    expect(chunks[0].sectionTitle).toBe("CLÁUSULA 5 – RISCOS EXCLUÍDOS");
  });
  it("divide seções longas com sobreposição e sem trecho só de sobreposição", () => {
    const { chunks } = buildChunks([{ pageNumber: 3, text: Array.from({ length: 12 }, () => long(100)).join("\n\n") }]);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.wordCount).toBeLessThanOrEqual(300);
    expect(chunks.at(-1)!.wordCount).toBeGreaterThan(40);
  });
});

describe("veredito de qualidade", () => {
  const page = (n: number, flags: string[] = [], chars = 1500) =>
    ({ pageNumber: n, flags, charCount: chars, printedPageLabel: null, extractionMethod: "texto_digital", ocrConfidence: null }) as never;
  it("documento bom com seções é apto", () => {
    expect(summarizeQuality([page(1), page(2)], 4, 3).status).toBe("apto");
  });
  it("muitas páginas ilegíveis é falha crítica", () => {
    const pages = [page(1), page(2, ["pagina_vazia"], 0), page(3, ["ocr_critico"]), page(4)];
    expect(summarizeQuality(pages, 3, 2).status).toBe("falha_critica");
  });
  it("tabelas ou ausência de seções exigem ressalva", () => {
    expect(summarizeQuality([page(1, ["possivel_tabela"])], 2, 1).status).toBe("apto_com_ressalvas");
    expect(summarizeQuality([page(1)], 2, 0).status).toBe("apto_com_ressalvas");
  });
});
