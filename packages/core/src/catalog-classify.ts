/**
 * Classificação automática dos PDFs das páginas das seguradoras: RAMO, PRODUTO e DATA, a partir do
 * nome do arquivo e do texto do link. As seguradoras usam nomes como
 *   "1752091-CG-Resid-Habitual-julho-24.pdf", "CG-Res-Veraneio-Premium-nov-26.pdf",
 *   "2021_cg37_1752091_Seguro_Residencia_Habitual_14-08-2021.pdf".
 * O resultado é só uma SUGESTÃO: o coordenador confere (e pode corrigir) antes de aprovar o download.
 */

export const plainText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Arquivos com mais de 5 anos nunca são baixados (decisão do responsável). */
export const MAX_AGE_YEARS = 5;

export function fileNameOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "").replace(/\.pdf$/i, "");
  } catch {
    return "";
  }
}

function folderOf(url: string): string {
  try {
    const parts = decodeURIComponent(new URL(url).pathname).split("/");
    return parts.slice(0, -1).join(" ");
  } catch {
    return "";
  }
}

/** Separa letras de números ("01dez2023" → "01 dez 2023", "maio23" → "maio 23"). */
function tokens(s: string): string[] {
  return plainText(s)
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .split(" ")
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Datas
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, janeiro: 1, fev: 2, fevereiro: 2, mar: 3, marco: 3, abr: 4, abril: 4, mai: 5, maio: 5,
  jun: 6, junho: 6, jul: 7, julho: 7, ago: 8, agosto: 8, set: 9, setembro: 9, out: 10, outubro: 10,
  nov: 11, novembro: 11, dez: 12, dezembro: 12,
};

const isNum = (t: string | undefined) => !!t && /^\d+$/.test(t);
function year(t: string | undefined): number | null {
  if (!isNum(t)) return null;
  const n = Number(t);
  if (t!.length === 4 && n >= 1990 && n <= 2100) return n;
  if (t!.length === 2) return 2000 + n;
  return null;
}
function day(t: string | undefined): number | null {
  if (!isNum(t) || t!.length > 2) return null;
  const n = Number(t);
  return n >= 1 && n <= 31 ? n : null;
}
function iso(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
}

/** Todas as datas encontradas no texto, na ordem em que aparecem. */
export function datesIn(text: string): string[] {
  const t = tokens(text);
  const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const month = MONTHS[t[i]];
    if (month) {
      // [dia] MÊS ano   ·   MÊS dia ano
      // "agosto-15-2025" (mês, dia, ano de 4 dígitos) tem prioridade sobre "julho-24" (mês, ano)
      const d2 = day(t[i + 1]);
      const y2 = t[i + 2]?.length === 4 ? year(t[i + 2]) : null;
      if (d2 !== null && y2 !== null) {
        const d = iso(y2, month, d2);
        if (d) out.push(d);
        i += 2;
        continue;
      }
      const before = day(t[i - 1]);
      const after = year(t[i + 1]);
      if (after !== null) {
        const d = iso(after, month, before ?? 1);
        if (d) out.push(d);
        i += 1;
      }
      continue;
    }
    // ano mês dia (numérico, ano com 4 dígitos): 2026-03-01
    if (t[i]?.length === 4 && year(t[i]) !== null && isNum(t[i + 1]) && t[i + 1].length <= 2 && day(t[i + 2]) !== null) {
      const date = iso(Number(t[i]), Number(t[i + 1]), Number(t[i + 2]));
      if (date) {
        out.push(date);
        i += 2;
        continue;
      }
    }
    // dia mês ano (numérico): 14-08-2021, 15-02-25
    const d = day(t[i]);
    const m = isNum(t[i + 1]) && t[i + 1].length <= 2 ? Number(t[i + 1]) : 0;
    const y = year(t[i + 2]);
    if (d !== null && m >= 1 && m <= 12 && y !== null && !MONTHS[t[i - 1]]) {
      const date = iso(y, m, d);
      if (date) {
        out.push(date);
        i += 2;
        continue;
      }
    }
    // mês ano (numérico, mês com 2 dígitos e ano com 4): "Auto_01.2025" → 01/01/2025
    if (t[i]?.length === 2 && isNum(t[i]) && Number(t[i]) >= 1 && Number(t[i]) <= 12 && t[i + 1]?.length === 4 && year(t[i + 1]) !== null && !isNum(t[i - 1])) {
      const date = iso(Number(t[i + 1]), Number(t[i]), 1);
      if (date) {
        out.push(date);
        i += 1;
      }
    }
  }
  return out;
}

/** Data de início (e fim, para nomes como "01-12-2023-a-19-09-2024") pelo nome do arquivo ou texto do link. */
export function linkDates(linkText: string, url: string): { from: string | null; until: string | null } {
  const found = datesIn(fileNameOf(url));
  const dates = found.length ? found : datesIn(linkText);
  const from = dates[0] ?? null;
  const until = dates[1] && from && dates[1] > from ? dates[1] : null;
  return { from, until };
}

export function isTooOld(date: string | null, today = new Date()): boolean {
  if (!date) return false;
  const limit = new Date(Date.UTC(today.getUTCFullYear() - MAX_AGE_YEARS, today.getUTCMonth(), today.getUTCDate()));
  return date < limit.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Ramo
// ---------------------------------------------------------------------------

export interface LineForClassification {
  id: string;
  name: string;
  keywords: string[];
}

/** Palavras usuais das seguradoras para os ramos mais comuns (somadas às cadastradas em cada ramo). */
const BUILTIN_KEYWORDS: Record<string, string[]> = {
  residencial: ["resid", "residencia", "residencias", "residencial"],
  veraneio: ["veraneio"],
  auto: ["auto", "automovel", "automoveis", "autos"],
  automovel: ["auto", "automovel", "automoveis", "autos"],
  empresarial: ["empresarial", "empresa", "empresas"],
  condominio: ["condominio", "condominios"],
  vida: ["vida"],
};

/**
 * Ramos padrão: quando o nome dos PDFs ou o endereço da página indicam um deles e ele ainda não está
 * cadastrado, o sistema cadastra sozinho, sempre com este nome exato (sem digitação, sem duplicidade).
 */
export const STANDARD_LINES = ["Residencial", "Automóvel", "Empresarial", "Condomínio", "Vida", "Veraneio"] as const;

/** Prefixo dos ramos padrão ainda não cadastrados, usados como candidatos na classificação. */
export const STANDARD_PREFIX = "padrao:";

/** Ramos cadastrados + ramos padrão que ainda não existem (com id "padrao:<nome>"). */
export function withStandardLines(lines: LineForClassification[]): LineForClassification[] {
  const have = new Set(lines.map((l) => plainText(l.name)));
  const extra = STANDARD_LINES.filter((n) => !have.has(plainText(n))).map((n) => ({ id: `${STANDARD_PREFIX}${n}`, name: n, keywords: [] }));
  return [...lines, ...extra];
}

/**
 * Ramo da página: o que mais aparece nos nomes dos PDFs; empate ou nada → o que o endereço da página
 * indica; nada → null (o coordenador escolhe).
 */
export function detectPageLine(pageUrl: string, links: Array<{ text: string; url: string }>, lines: LineForClassification[]): string | null {
  const count = new Map<string, number>();
  for (const l of links) {
    const id = classifyLine(l.text, l.url, lines);
    if (id) count.set(id, (count.get(id) ?? 0) + 1);
  }
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1]);
  const fromUrl = classifyLine("", pageUrl.replace(/[?#].*$/, "") + "/x", lines);
  if (fromUrl) return fromUrl;
  if (ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1])) return ranked[0][0];
  return null;
}

// ---------------------------------------------------------------------------
// Trava de origem: site e nome da seguradora
// ---------------------------------------------------------------------------

const SECOND_LEVEL = new Set(["com", "net", "org", "gov", "edu", "co", "adv", "seg", "ind", "inf"]);

/** Site (domínio registrado) de um endereço: https://www.portoseguro.com.br/x → portoseguro.com.br. */
export function siteDomain(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
  if (/^[\d.]+$/.test(host) || !host.includes(".")) return host;
  const parts = host.split(".");
  const n = parts.length >= 3 && parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-n).join(".");
}

const GENERIC_NAME_WORDS = new Set(["seguro", "seguros", "seguradora", "companhia", "cia", "brasil", "gerais", "ltda", "s/a", "sa", "de", "do", "da", "dos", "das", "e"]);

/** Palavras que identificam a seguradora num texto (ex.: "Porto Seguro" → porto). */
export function insurerNameWords(name: string): string[] {
  const words = tokens(name).filter((w) => w.length >= 3 && !GENERIC_NAME_WORDS.has(w));
  return words.length ? words : [plainText(name)];
}

/** O texto do PDF menciona a seguradora? (basta uma das palavras que a identificam). */
export function textMentionsInsurer(text: string, insurerName: string): boolean {
  const words = new Set(tokens(text));
  return insurerNameWords(insurerName).some((w) => words.has(w));
}

export function keywordsOf(line: LineForClassification): string[] {
  const name = plainText(line.name);
  return [...new Set([name, ...(BUILTIN_KEYWORDS[name] ?? []), ...line.keywords.map(plainText)].filter((k) => k.length >= 3))];
}

/**
 * Posição da última ocorrência da palavra-chave (-1 se não houver). Uma palavra de 5+ letras vale
 * também como começo de palavra ("resid" → "residencial"); as curtas só valem inteiras ("auto" ≠ "autorizacao").
 */
function lastMatch(words: string[], keyword: string): number {
  const kw = keyword.split(" ");
  for (let i = words.length - kw.length; i >= 0; i--) {
    const ok = kw.every((k, j) => {
      const w = words[i + j];
      return w === k || (kw.length === 1 && k.length >= 5 && w.startsWith(k));
    });
    if (ok) return i;
  }
  return -1;
}

/**
 * Ramo sugerido. O nome do arquivo vale mais que a pasta; se o nome tiver dois ramos
 * (ex.: "Resid-Veraneio"), vale o que aparece por último, que costuma ser o mais específico.
 */
export function classifyLine(linkText: string, url: string, lines: LineForClassification[]): string | null {
  const sources = [fileNameOf(url), linkText, folderOf(url)];
  for (const source of sources) {
    const words = tokens(source);
    let best: { id: string; pos: number } | null = null;
    for (const line of lines) {
      for (const kw of keywordsOf(line)) {
        const pos = lastMatch(words, kw);
        if (pos >= 0 && (!best || pos > best.pos)) best = { id: line.id, pos };
      }
    }
    if (best) return best.id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Produto
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  "cg", "cgs", "condicoes", "condicao", "gerais", "geral", "seguro", "seguros", "segurado", "de", "da", "do", "das", "dos",
  "e", "ou", "a", "o", "para", "com", "em", "no", "na", "pdf", "versao", "vigencia", "vigente", "atualizado", "final",
  "download", "baixar", "porto", "res",
]);

/**
 * Nome do produto: o que sobra do nome do arquivo depois de tirar ramo, seguradora, datas, códigos e
 * palavras genéricas. Ex.: "1752091-CG-Resid-Habitual-julho-24" → "Habitual". Sem sobra → null.
 */
export function productNameFor(url: string, insurerName: string, lines: LineForClassification[]): string | null {
  const lineWords = lines.flatMap(keywordsOf);
  const insurerWords = new Set(tokens(insurerName));
  const isLineWord = (w: string) => lineWords.some((k) => !k.includes(" ") && (w === k || (k.length >= 5 && w.startsWith(k))));
  const kept: string[] = [];
  for (let w of plainText(fileNameOf(url)).split(" ")) {
    // "cgresid" → "resid" (o "cg" colado ao ramo)
    if (w.startsWith("cg") && w.length > 5) w = w.slice(2);
    for (const part of w.replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2").split(" ")) {
      if (part.length < 3 || /\d/.test(part) || STOPWORDS.has(part) || MONTHS[part] || insurerWords.has(part) || isLineWord(part)) continue;
      if (!kept.includes(part)) kept.push(part);
    }
  }
  if (!kept.length) return null;
  return kept
    .slice(0, 4)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ")
    .slice(0, 80);
}

// ---------------------------------------------------------------------------
// Versão atual de cada produto
// ---------------------------------------------------------------------------

export interface ClassifiedLink {
  id: string;
  lineId: string | null;
  productName: string | null;
  linkDate: string | null;
}

/** Chave do produto: ramo + nome do produto (sem acentos). */
export const productKey = (l: Pick<ClassifiedLink, "lineId" | "productName">) => `${l.lineId ?? "?"}|${plainText(l.productName ?? "")}`;

/** Ids dos links que são a versão mais recente (com data) de cada produto. */
export function currentLinkIds(links: ClassifiedLink[]): Set<string> {
  const best = new Map<string, ClassifiedLink>();
  for (const l of links) {
    if (!l.lineId || !l.linkDate) continue;
    const key = productKey(l);
    const cur = best.get(key);
    if (!cur || l.linkDate > cur.linkDate!) best.set(key, l);
  }
  return new Set([...best.values()].map((l) => l.id));
}
