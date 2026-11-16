import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/server/homologation/csv";
import { evaluate, passed, type EvaluatedSource } from "@/lib/server/homologation/evaluate";
import { parseQuestions, type QuestionRow } from "@/lib/server/homologation/questions";

describe("planilha CSV", () => {
  it("lê o formato do Excel em português (;), aspas, quebras de linha e BOM", () => {
    const text = '﻿pergunta;ramo\r\n"Cobre; enchente?";Residencial\r\n"Linha 1\nlinha ""2""";Auto\r\n;\r\n';
    expect(parseCsv(text)).toEqual([
      ["pergunta", "ramo"],
      ["Cobre; enchente?", "Residencial"],
      ['Linha 1\nlinha "2"', "Auto"],
    ]);
  });

  it("lê o formato internacional (,)", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("escreve para o Excel e neutraliza fórmulas", () => {
    const csv = toCsv([["texto", "=SOMA(A1)"], ["a;b", 'diz "oi"']]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("'=SOMA(A1)");
    expect(csv).toContain('"a;b";"diz ""oi"""');
    expect(parseCsv(csv)[1]).toEqual(["a;b", 'diz "oi"']);
  });
});

describe("perguntas da homologação", () => {
  const header = "Número;Pergunta;Ramo;Seguradoras;Modo;Resposta esperada;Deve conter;Documento esperado;Página esperada;Sem resposta";

  it("aceita cabeçalhos com acentos e listas separadas por /", () => {
    const { rows, errors } = parseQuestions(
      `${header}\n1;A Alfa cobre alagamento?;Empresarial;Seguradora Alfa / Seguradora Beta;comparar;Sim, cláusula 3.2;alagamento / 3.2;Condições Gerais alfa;4;\n2;Cobre ataque de dragão?;Empresarial;;;;;;;sim`,
    );
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({
      id: "1",
      insurerNames: ["Seguradora Alfa", "Seguradora Beta"],
      mode: "comparar",
      mustContain: ["alagamento", "3.2"],
      expectedPage: 4,
      expectNoAnswer: false,
    });
    expect(rows[1]).toMatchObject({ mode: "todas", expectNoAnswer: true, expectedPage: null });
  });

  it("aponta os problemas com o número da linha", () => {
    const { errors } = parseQuestions(`${header}\n1;Oi;Auto\n2;Pergunta válida aqui?;;\n3;Outra pergunta?;Auto;;voar\n3;Mais uma?;Auto;;;;;;abc`);
    expect(errors).toEqual([
      "Linha 2: pergunta vazia ou curta demais.",
      "Linha 3: informe o ramo.",
      'Linha 4: modo "voar" desconhecido (use todas, comparar, uma ou clausula).',
      'Linha 5: página esperada "abc" não é um número.',
    ]);
    expect(parseQuestions("ramo\nAuto").errors).toEqual(['Falta a coluna "pergunta".']);
  });
});

describe("conferência automática", () => {
  const row = (over: Partial<QuestionRow> = {}): QuestionRow => ({
    line: 2, id: "1", question: "Cobre alagamento?", lineName: "Empresarial", insurerNames: [], mode: "todas",
    expectedAnswer: "", mustContain: ["Alagamento"], expectedDocument: "condicoes gerais", expectedPage: 4, expectNoAnswer: false, referenceDate: null, ...over,
  });
  const src = (over: Partial<EvaluatedSource> = {}): EvaluatedSource => ({
    label: "T1", insurerName: "Alfa", documentTitle: "Condições Gerais Alfa", versionLabel: "1.0",
    pageStart: 3, pageEnd: 5, printedPageStart: null, sectionTitle: null, excerpt: "", ...over,
  });

  it("confere termos (sem acento), documento, página e posição do trecho certo", () => {
    const c = evaluate(row(), { answered: true, text: "Há cobertura de ALAGAMENTO [T2].", sources: [src({ pageStart: 9, pageEnd: 9 }), src({ label: "T2" })] });
    expect(c).toEqual({ statusOk: true, termsFound: ["Alagamento"], termsMissing: [], documentOk: true, pageOk: true, firstMatchRank: 2 });
    expect(passed(c, row())).toBe(true);
  });

  it("falha quando cita a página errada ou falta um termo", () => {
    const c = evaluate(row({ mustContain: ["alagamento", "carência"] }), { answered: true, text: "alagamento", sources: [src({ pageStart: 10, pageEnd: 11 })] });
    expect(c.pageOk).toBe(false);
    expect(c.termsMissing).toEqual(["carência"]);
    expect(passed(c, row())).toBe(false);
  });

  it("aceita a página impressa no rodapé do documento", () => {
    const c = evaluate(row(), { answered: true, text: "alagamento", sources: [src({ pageStart: 10, pageEnd: 10, printedPageStart: "4" })] });
    expect(c.pageOk).toBe(true);
  });

  it("pergunta sem resposta nos documentos: passa só se o sistema disser que não encontrou", () => {
    const r = row({ expectNoAnswer: true, mustContain: [], expectedDocument: "", expectedPage: null });
    expect(passed(evaluate(r, { answered: false, text: "Não identificado", sources: [] }), r)).toBe(true);
    expect(passed(evaluate(r, { answered: true, text: "Sim, cobre", sources: [src()] }), r)).toBe(false);
  });
});

describe("data da contratação", () => {
  it("planilha aceita DD/MM/AAAA e AAAA-MM-DD e aponta data inválida", () => {
    const h = "pergunta;ramo;data_contratacao";
    const ok = parseQuestions(`${h}\nPergunta um aqui?;Auto;15/03/2025\nPergunta dois aqui?;Auto;2025-03-15\nPergunta três aqui?;Auto;`);
    expect(ok.rows.map((r) => r.referenceDate)).toEqual(["2025-03-15", "2025-03-15", null]);
    expect(parseQuestions(`${h}\nPergunta um aqui?;Auto;31/02/2025`).errors).toEqual(['Linha 2: data da contratação "31/02/2025" inválida (use DD/MM/AAAA).']);
  });

  it("sugere o início da vigência pelo texto do documento", async () => {
    const { suggestValidityStart, dayBefore } = await import("@/lib/shared/validity-date");
    expect(suggestValidityStart([{ pageNumber: 1, text: "PORTO SEGURO\nMANUAL DO SEGURADO\nVigência a partir de 15/11/2026\nOlá" }])).toMatchObject({ date: "2026-11-15", page: 1 });
    expect(suggestValidityStart([{ pageNumber: 2, text: "Condições válidas. A partir de 1º de março de 2025 aplica-se" }])?.date).toBe("2025-03-01");
    expect(suggestValidityStart([{ pageNumber: 1, text: "Vigente desde 03.04.2024" }])?.date).toBe("2024-04-03");
    // A frase com "vigência" tem prioridade sobre outro "a partir de".
    expect(suggestValidityStart([{ pageNumber: 1, text: "A partir de 01/01/2020 o telefone mudou." }, { pageNumber: 2, text: "Vigência: 10/08/2025" }])?.date).toBe("2025-08-10");
    expect(suggestValidityStart([{ pageNumber: 1, text: "Vigência a partir de 31/02/2025" }])).toBeNull();
    expect(suggestValidityStart([{ pageNumber: 1, text: "Sem datas aqui" }])).toBeNull();
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
  });
});
