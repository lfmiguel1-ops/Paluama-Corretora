import type { QuestionRow } from "./questions";

/** Fonte usada na resposta (com IA) ou trecho mostrado (sem IA). */
export interface EvaluatedSource {
  label: string;
  insurerName: string;
  documentTitle: string;
  versionLabel: string;
  pageStart: number;
  pageEnd: number;
  printedPageStart: string | null;
  sectionTitle: string | null;
  excerpt: string;
}

export interface Checks {
  /** A situação bateu com o esperado ("não encontrado" × respondida). null = não se aplica. */
  statusOk: boolean | null;
  termsFound: string[];
  termsMissing: string[];
  /** O documento esperado aparece nas fontes. null = não informado na planilha. */
  documentOk: boolean | null;
  /** A página esperada aparece nas fontes do documento esperado. null = não informada. */
  pageOk: boolean | null;
  /** Posição (1 = primeiro) do primeiro trecho do documento/página esperados. */
  firstMatchRank: number | null;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");

function sourceMatches(row: QuestionRow, s: EvaluatedSource, withPage: boolean): boolean {
  if (row.expectedDocument && !plain(s.documentTitle).includes(plain(row.expectedDocument))) return false;
  if (!withPage || row.expectedPage == null) return true;
  const p = row.expectedPage;
  return (p >= s.pageStart && p <= s.pageEnd) || (s.printedPageStart != null && Number(s.printedPageStart) === p);
}

/**
 * Conferência automática. Não substitui a avaliação humana: confere se a situação, os termos-chave,
 * o documento e a página esperados aparecem. "Correta ou não" é marcado por quem conhece o assunto.
 */
export function evaluate(row: QuestionRow, input: { answered: boolean | null; text: string; sources: EvaluatedSource[] }): Checks {
  const haystack = plain([input.text, ...input.sources.map((s) => s.excerpt)].join(" \n "));
  const termsFound = row.mustContain.filter((t) => haystack.includes(plain(t)));
  const termsMissing = row.mustContain.filter((t) => !termsFound.includes(t));

  const statusOk = input.answered == null ? null : row.expectNoAnswer ? !input.answered : input.answered;
  const hasDoc = Boolean(row.expectedDocument);
  const hasPage = row.expectedPage != null;
  const documentOk = hasDoc ? input.sources.some((s) => sourceMatches(row, s, false)) : null;
  const pageOk = hasPage ? input.sources.some((s) => sourceMatches(row, s, true)) : null;
  const rankIndex = hasDoc || hasPage ? input.sources.findIndex((s) => sourceMatches(row, s, true)) : -1;

  return { statusOk, termsFound, termsMissing, documentOk, pageOk, firstMatchRank: rankIndex >= 0 ? rankIndex + 1 : null };
}

/** Passou em todas as conferências automáticas que se aplicam. */
export function passed(checks: Checks, row: QuestionRow): boolean {
  if (checks.statusOk === false) return false;
  // Quando a resposta esperada é "não encontrado", documento e página não se aplicam.
  if (row.expectNoAnswer) return true;
  return checks.termsMissing.length === 0 && checks.documentOk !== false && checks.pageOk !== false;
}
