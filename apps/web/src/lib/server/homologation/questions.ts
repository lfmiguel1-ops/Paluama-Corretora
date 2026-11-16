import { CONSULT_MODES, type ConsultMode } from "@paluama/db";
import { parseCsv } from "./csv";

/** Uma linha da planilha de perguntas da homologação. */
export interface QuestionRow {
  /** Número da linha na planilha (para o relatório). */
  line: number;
  id: string;
  question: string;
  lineName: string;
  insurerNames: string[];
  mode: ConsultMode;
  expectedAnswer: string;
  mustContain: string[];
  expectedDocument: string;
  expectedPage: number | null;
  expectNoAnswer: boolean;
  /** Data da contratação/renovação (AAAA-MM-DD) para pesquisar nas versões daquela época. */
  referenceDate: string | null;
}

/** Colunas aceitas (o cabeçalho é comparado sem acentos, maiúsculas ou espaços). */
const COLUMNS = {
  id: ["id", "numero", "n"],
  question: ["pergunta"],
  lineName: ["ramo"],
  insurerNames: ["seguradoras", "seguradora"],
  mode: ["modo", "tipo"],
  expectedAnswer: ["respostaesperada", "resposta"],
  mustContain: ["devecitar", "deveconter", "termos", "palavraschave"],
  expectedDocument: ["documentoesperado", "documento"],
  expectedPage: ["paginaesperada", "pagina"],
  expectNoAnswer: ["semresposta", "naoencontrado"],
  referenceDate: ["datacontratacao", "datadacontratacao", "datarenovacao", "datareferencia"],
} as const;

const MODE_ALIASES: Record<string, ConsultMode> = {
  todas: "todas",
  "": "todas",
  geral: "todas",
  comparar: "comparar",
  comparacao: "comparar",
  uma: "uma",
  "uma seguradora": "uma",
  clausula: "clausula",
};

const key = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/** Listas dentro de uma célula: "Porto / Allianz" ou "alagamento | inundação". */
const list = (cell: string) =>
  cell
    .split(/[|/\n]/)
    .map((v) => v.trim())
    .filter(Boolean);

/** Aceita 31/12/2025 (como o Excel mostra) ou 2025-12-31. */
function parseDate(cell: string): string | null | undefined {
  if (!cell) return null;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cell);
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell);
  const [y, m, d] = br ? [Number(br[3]), Number(br[2]), Number(br[1])] : isoMatch ? [Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])] : [0, 0, 0];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (!y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const yes = (cell: string) => ["sim", "s", "x", "yes", "verdadeiro", "1"].includes(plain(cell));

export interface ParsedQuestions {
  rows: QuestionRow[];
  errors: string[];
}

export function parseQuestions(text: string): ParsedQuestions {
  const table = parseCsv(text);
  const errors: string[] = [];
  if (table.length < 2) return { rows: [], errors: ["A planilha está vazia ou só tem o cabeçalho."] };

  const header = table[0].map(key);
  const col = {} as Record<keyof typeof COLUMNS, number>;
  for (const [field, names] of Object.entries(COLUMNS) as Array<[keyof typeof COLUMNS, readonly string[]]>) {
    col[field] = header.findIndex((h) => names.includes(h));
  }
  if (col.question < 0) errors.push('Falta a coluna "pergunta".');
  if (col.lineName < 0) errors.push('Falta a coluna "ramo".');
  if (errors.length) return { rows: [], errors };

  const cell = (r: string[], field: keyof typeof COLUMNS) => (col[field] >= 0 ? (r[col[field]] ?? "").trim() : "");
  const rows: QuestionRow[] = [];
  const seen = new Set<string>();

  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const question = cell(r, "question");
    const lineName = cell(r, "lineName");
    if (!question && !lineName) return;
    if (question.length < 5) return void errors.push(`Linha ${line}: pergunta vazia ou curta demais.`);
    if (!lineName) return void errors.push(`Linha ${line}: informe o ramo.`);

    const modeCell = plain(cell(r, "mode"));
    const mode = MODE_ALIASES[modeCell] ?? (CONSULT_MODES as readonly string[]).find((m) => m === modeCell);
    if (!mode) return void errors.push(`Linha ${line}: modo "${cell(r, "mode")}" desconhecido (use todas, comparar, uma ou clausula).`);

    const pageCell = cell(r, "expectedPage");
    const expectedPage = pageCell ? Number(pageCell.replace(/[^\d]/g, "")) : null;
    if (pageCell && (!expectedPage || expectedPage < 1)) return void errors.push(`Linha ${line}: página esperada "${pageCell}" não é um número.`);

    const referenceDate = parseDate(cell(r, "referenceDate"));
    if (referenceDate === undefined) return void errors.push(`Linha ${line}: data da contratação "${cell(r, "referenceDate")}" inválida (use DD/MM/AAAA).`);

    const id = cell(r, "id") || String(line - 1);
    if (seen.has(id)) return void errors.push(`Linha ${line}: o número "${id}" está repetido.`);
    seen.add(id);

    rows.push({
      line,
      id,
      question,
      lineName,
      insurerNames: list(cell(r, "insurerNames")),
      mode: mode as ConsultMode,
      expectedAnswer: cell(r, "expectedAnswer"),
      mustContain: list(cell(r, "mustContain")),
      expectedDocument: cell(r, "expectedDocument"),
      expectedPage,
      expectNoAnswer: yes(cell(r, "expectNoAnswer")),
      referenceDate,
    });
  });
  return { rows, errors };
}
