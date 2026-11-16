/**
 * Sugere a data de início de vigência lendo o texto das primeiras páginas do documento
 * (ex.: "Vigência a partir de 15/11/2026", "A partir de 15 de novembro de 2026").
 * É só uma sugestão: o gestor confere e confirma na aprovação.
 */

const MONTHS: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

export interface ValiditySuggestion {
  /** AAAA-MM-DD */
  date: string;
  page: number;
  snippet: string;
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function iso(day: number, month: number, year: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const NUMERIC = String.raw`(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})`;
const WRITTEN = String.raw`(\d{1,2})[oº°]?\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(\d{4})`;
// Em ordem de confiança: com a palavra "vigência" antes; depois só "a partir de".
const PATTERNS = [
  new RegExp(String.raw`vigen(?:cia|te)[^\n\d]{0,30}?(?:a partir de|desde|em|:)\s*` + NUMERIC),
  new RegExp(String.raw`vigen(?:cia|te)[^\n\d]{0,30}?(?:a partir de|desde|em|:)\s*` + WRITTEN),
  new RegExp(String.raw`a partir de\s+` + NUMERIC),
  new RegExp(String.raw`a partir de\s+` + WRITTEN),
];

export function suggestValidityStart(pages: Array<{ pageNumber: number; text: string }>): ValiditySuggestion | null {
  const first = [...pages].sort((a, b) => a.pageNumber - b.pageNumber).slice(0, 5);
  for (const pattern of PATTERNS) {
    for (const page of first) {
      const text = plain(page.text);
      const m = pattern.exec(text);
      if (!m) continue;
      const [, a, b, c] = m;
      const date = /^\d+$/.test(b) ? iso(Number(a), Number(b), Number(c)) : iso(Number(a), MONTHS[b], Number(c));
      if (!date) continue;
      // Trecho original (com acentos) para o gestor conferir.
      const snippet = page.text.slice(Math.max(0, m.index - 10), m.index + m[0].length + 10).replace(/\s+/g, " ").trim();
      return { date, page: page.pageNumber, snippet };
    }
  }
  return null;
}

/** Dia anterior (AAAA-MM-DD), para encerrar a vigência da versão substituída. */
export function dayBefore(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
