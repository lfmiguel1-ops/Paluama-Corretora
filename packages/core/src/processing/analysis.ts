/**
 * Análise do texto extraído (funções puras, sem banco nem arquivos):
 * qualidade por página, número impresso, seções/cláusulas, trechos e veredito de qualidade.
 *
 * Princípio: nunca inventar texto. Onde a extração falhou, a falha é sinalizada para revisão.
 */
import type { PageFlag, QualityStatus, QualitySummary } from "@paluama/db";

/** Abaixo disto (letras + números), a página é tratada como sem texto digital. */
export const MIN_MEANINGFUL_CHARS = 30;
export const OCR_LOW_CONFIDENCE = 75;
export const OCR_CRITICAL_CONFIDENCE = 55;

export function meaningfulChars(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
}

export function needsOcr(text: string): boolean {
  return meaningfulChars(text) < MIN_MEANINGFUL_CHARS;
}

const MONEY_OR_PERCENT = /R\$\s*\d|\d+(?:[.,]\d+)?\s*%/;

function looksLikeTable(text: string): boolean {
  const lines = text.split("\n");
  const columnar = lines.filter((l) => (l.trim().match(/\S\s{2,}\S/g) ?? []).length >= 2).length;
  const numeric = lines.filter((l) => (l.match(/\d+(?:[.,]\d+)*/g) ?? []).length >= 3).length;
  return columnar >= 4 || numeric >= 4;
}

function noiseRatio(text: string): number {
  const visible = text.replace(/\s/g, "");
  if (!visible) return 0;
  const odd = visible.replace(/[\p{L}\p{N}.,;:!?()[\]\-–—/%$ºª°'"“”‘’§&*+=<>@#_]/gu, "").length;
  return odd / visible.length;
}

export interface PageAnalysisInput {
  text: string;
  method: "texto_digital" | "ocr";
  ocrConfidence: number | null;
}

export interface PageAnalysis {
  flags: PageFlag[];
  charCount: number;
  printedPageLabel: string | null;
  extractionMethod: "texto_digital" | "ocr" | "vazia";
}

export function analyzePage({ text, method, ocrConfidence }: PageAnalysisInput): PageAnalysis {
  const flags: PageFlag[] = [];
  const chars = meaningfulChars(text);
  const empty = chars < MIN_MEANINGFUL_CHARS;
  if (empty) flags.push("pagina_vazia");
  if (method === "ocr" && !empty && ocrConfidence !== null) {
    if (ocrConfidence < OCR_CRITICAL_CONFIDENCE) flags.push("ocr_critico");
    else if (ocrConfidence < OCR_LOW_CONFIDENCE) flags.push("ocr_baixa_confianca");
    if (ocrConfidence < OCR_LOW_CONFIDENCE && MONEY_OR_PERCENT.test(text)) flags.push("valores_baixa_confianca");
  }
  if (!empty && looksLikeTable(text)) flags.push("possivel_tabela");
  if (!empty && noiseRatio(text) > 0.15) flags.push("texto_ruidoso");
  return {
    flags,
    charCount: chars,
    printedPageLabel: empty ? null : findPrintedPageLabel(text),
    extractionMethod: empty ? "vazia" : method,
  };
}

/** Número impresso na folha (cabeçalho ou rodapé), ex.: "12", "Página 12", "12 de 40", "12/40". */
export function findPrintedPageLabel(text: string): string | null {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const candidates = [...lines.slice(-3).reverse(), ...lines.slice(0, 2)];
  for (const line of candidates) {
    const m = line.match(/^(?:p[áa]g(?:ina)?\.?\s*)?(\d{1,4})(?:\s*(?:de|\/)\s*\d{1,4})?$/i);
    if (m) return m[1];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Seções e cláusulas
// ---------------------------------------------------------------------------

const KEYWORD_HEADING =
  /^(CL[ÁA]USULA|CAP[ÍI]TULO|SE[ÇC][ÃA]O|T[ÍI]TULO|ANEXO|PARTE)\s+([\dIVXLC]+|[A-ZÁÉÍÓÚ]+)[ºª°.]?(\s*[-–—:.]\s*|\s+|$)/i;
const NUMBERED_CAPS_HEADING = /^\d{1,2}(?:\.\d{1,2}){0,2}\.?\s*[-–—]?\s*[A-ZÁÂÃÉÊÍÓÔÕÚÇ][A-ZÁÂÃÉÊÍÓÔÕÚÇ0-9 ,;:()/-]{3,100}$/;

function isAllCapsTitle(line: string): boolean {
  if (line.length < 6 || line.length > 90) return false;
  if (/[.;]$/.test(line)) return false;
  const letters = line.match(/\p{L}/gu) ?? [];
  if (letters.length < 5) return false;
  const upper = letters.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase()).length;
  return upper / letters.length > 0.9 && line.split(/\s+/).length >= 2;
}

/** Retorna o título da seção se a linha for um cabeçalho de cláusula/seção. */
export function detectHeading(rawLine: string): string | null {
  const line = rawLine.replace(/\s+/g, " ").trim();
  if (!line || line.length > 140) return null;
  if (KEYWORD_HEADING.test(line)) return line;
  if (NUMBERED_CAPS_HEADING.test(line)) return line;
  if (isAllCapsTitle(line)) return line;
  return null;
}

// ---------------------------------------------------------------------------
// Trechos (chunks)
// ---------------------------------------------------------------------------

/**
 * Subitem numerado com título curto no início da linha, ex.: "3.2 Alagamento e inundação: cobre…"
 * ou "5.1. Danos elétricos – …". Vira subseção da cláusula atual (melhora busca e citação).
 */
const SUBITEM = /^(\d{1,2}(?:\.\d{1,2}){1,3})\.?\s+([A-ZÁÂÃÉÊÍÓÔÕÚÇ][^:.;–—]{2,70}?)\s*[:–—]\s*\S/u;

export function detectSubitem(line: string): string | null {
  const m = line.trim().match(SUBITEM);
  return m ? `${m[1]} ${m[2].trim()}` : null;
}

export interface ChunkInputPage {
  pageNumber: number;
  text: string;
}

export interface Chunk {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  content: string;
  wordCount: number;
}

/**
 * ~220 palavras ≈ 1.400 caracteres: cabe inteiro no modelo de significado (que lê até ~512
 * "pedaços de palavra") e deixa as citações mais precisas.
 */
export const CHUNK_TARGET_WORDS = 220;
export const CHUNK_MAX_WORDS = 300;
export const CHUNK_OVERLAP_WORDS = 40;

interface Paragraph {
  text: string;
  page: number;
  words: number;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Divide um parágrafo grande demais em frases, sem cortar no meio de uma frase quando possível. */
function splitLong(p: Paragraph): Paragraph[] {
  if (p.words <= CHUNK_MAX_WORDS) return [p];
  const sentences = p.text.split(/(?<=[.;:])\s+/);
  const out: Paragraph[] = [];
  let buf: string[] = [];
  let n = 0;
  const flush = () => {
    if (buf.length) out.push({ text: buf.join(" "), page: p.page, words: n });
    buf = [];
    n = 0;
  };
  for (const s of sentences) {
    const w = wordCount(s);
    if (w > CHUNK_MAX_WORDS) {
      flush();
      const words = s.split(/\s+/);
      for (let i = 0; i < words.length; i += CHUNK_TARGET_WORDS) {
        const part = words.slice(i, i + CHUNK_TARGET_WORDS).join(" ");
        out.push({ text: part, page: p.page, words: wordCount(part) });
      }
      continue;
    }
    if (n + w > CHUNK_TARGET_WORDS) flush();
    buf.push(s);
    n += w;
  }
  flush();
  return out;
}

/**
 * Divide o documento em trechos de ~220 palavras, sem misturar seções diferentes,
 * guardando as páginas físicas de início e fim e o título da seção.
 */
export function buildChunks(pages: ChunkInputPage[]): { chunks: Chunk[]; sectionCount: number } {
  type Block = { section: string | null; paragraphs: Paragraph[] };
  const blocks: Block[] = [{ section: null, paragraphs: [] }];
  const sections = new Set<string>();
  let pendingHeading: string | null = null;
  let mainSection: string | null = null;

  for (const page of pages) {
    const paragraphs = page.text
      .replace(/\r/g, "")
      .split(/\n\s*\n/)
      .flatMap((block) => {
        // Cada linha que é cabeçalho vira um "parágrafo" próprio.
        const lines = block.split("\n");
        const out: string[] = [];
        let current: string[] = [];
        for (const line of lines) {
          if (detectSubitem(line) && current.length) {
            // Subitem numerado começa um novo parágrafo.
            out.push(current.join(" "));
            current = [line];
            continue;
          }
          if (detectHeading(line)) {
            if (current.length) out.push(current.join(" "));
            out.push(line);
            current = [];
          } else {
            current.push(line);
          }
        }
        if (current.length) out.push(current.join(" "));
        return out;
      })
      .map((t) => t.replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 0);

    for (const text of paragraphs) {
      const heading = detectHeading(text);
      if (heading) {
        // Junta "CLÁUSULA 5" + "RISCOS EXCLUÍDOS" quando vêm em linhas separadas.
        if (pendingHeading && pendingHeading.length < 25) {
          sections.delete(pendingHeading);
          pendingHeading = `${pendingHeading} – ${heading}`;
          blocks[blocks.length - 1].section = pendingHeading;
          sections.add(pendingHeading);
          mainSection = pendingHeading;
          continue;
        }
        pendingHeading = heading;
        mainSection = heading;
        blocks.push({ section: heading, paragraphs: [] });
        sections.add(heading);
        continue;
      }
      pendingHeading = null;
      const subitem = detectSubitem(text);
      if (subitem) {
        const section = mainSection ? `${mainSection} › ${subitem}` : subitem;
        blocks.push({ section, paragraphs: [] });
        sections.add(section);
      }
      for (const piece of splitLong({ text, page: page.pageNumber, words: wordCount(text) })) {
        blocks[blocks.length - 1].paragraphs.push(piece);
      }
    }
  }

  const chunks: Chunk[] = [];
  for (const block of blocks) {
    if (block.paragraphs.length === 0) continue;
    let buf: Paragraph[] = [];
    let words = 0;
    /** true quando o buffer contém apenas a sobreposição repetida do trecho anterior. */
    let onlyOverlap = false;
    const flush = (keepOverlap: boolean) => {
      if (buf.length === 0) return;
      const content = buf.map((p) => p.text).join("\n\n");
      chunks.push({
        chunkIndex: chunks.length,
        pageStart: buf[0].page,
        pageEnd: buf[buf.length - 1].page,
        sectionTitle: block.section,
        content: block.section ? `${block.section}\n\n${content}` : content,
        wordCount: words,
      });
      if (keepOverlap) {
        // Repete o fim do trecho anterior no início do próximo, para não perder contexto.
        const last = buf[buf.length - 1];
        const tail = last.text.split(/\s+/).slice(-CHUNK_OVERLAP_WORDS).join(" ");
        buf = last.words > CHUNK_OVERLAP_WORDS ? [{ text: tail, page: last.page, words: CHUNK_OVERLAP_WORDS }] : [last];
        words = buf[0].words;
        onlyOverlap = true;
      } else {
        buf = [];
        words = 0;
      }
    };
    for (const p of block.paragraphs) {
      if (words + p.words > CHUNK_TARGET_WORDS && words > 0 && !onlyOverlap) flush(true);
      buf.push(p);
      words += p.words;
      onlyOverlap = false;
    }
    // Não cria um trecho só com a sobreposição.
    if (!onlyOverlap) flush(false);
  }
  return { chunks, sectionCount: sections.size };
}

// ---------------------------------------------------------------------------
// Veredito de qualidade
// ---------------------------------------------------------------------------

export interface PageResult extends PageAnalysis {
  pageNumber: number;
  ocrConfidence: number | null;
}

export function summarizeQuality(
  pages: PageResult[],
  chunkCount: number,
  sectionCount: number,
): { status: QualityStatus; summary: QualitySummary } {
  const pageCount = pages.length;
  const withFlag = (flag: PageFlag) => pages.filter((p) => p.flags.includes(flag)).map((p) => p.pageNumber);
  const ocrPages = pages.filter((p) => p.extractionMethod === "ocr");
  const confidences = ocrPages.map((p) => p.ocrConfidence).filter((c): c is number => c !== null);
  const emptyPages = withFlag("pagina_vazia");
  const criticalPages = withFlag("ocr_critico");
  const totalCharacters = pages.reduce((sum, p) => sum + p.charCount, 0);

  const summary: QualitySummary = {
    pageCount,
    digitalPages: pages.filter((p) => p.extractionMethod === "texto_digital").length,
    ocrPages: ocrPages.length,
    emptyPages: emptyPages.length,
    lowConfidencePages: withFlag("ocr_baixa_confianca"),
    criticalPages,
    pagesWithTables: withFlag("possivel_tabela"),
    pagesWithLowConfidenceValues: withFlag("valores_baixa_confianca"),
    averageOcrConfidence: confidences.length
      ? Math.round((confidences.reduce((a, b) => a + b, 0) / confidences.length) * 10) / 10
      : null,
    totalCharacters,
    chunkCount,
    sectionCount,
    messages: [],
  };

  const badPages = new Set([...emptyPages, ...criticalPages]).size;
  const critical =
    pageCount === 0 || totalCharacters < 200 || chunkCount === 0 || badPages > Math.max(1, Math.floor(pageCount * 0.2));

  if (pageCount === 0) summary.messages.push("O PDF não tem páginas.");
  if (totalCharacters < 200) summary.messages.push("Quase nenhum texto pôde ser extraído do documento.");
  if (badPages > 0) {
    summary.messages.push(`${badPages} página(s) sem texto legível: conferir com o original antes de aprovar.`);
  }
  if (summary.lowConfidencePages.length) {
    summary.messages.push(`${summary.lowConfidencePages.length} página(s) com OCR de baixa confiança.`);
  }
  if (summary.pagesWithLowConfidenceValues.length) {
    summary.messages.push("Há valores em R$ ou % lidos com baixa confiança: conferir na página original.");
  }
  if (summary.pagesWithTables.length) {
    summary.messages.push(`${summary.pagesWithTables.length} página(s) com possíveis tabelas: conferir colunas e valores.`);
  }
  if (sectionCount === 0 && chunkCount > 0) {
    summary.messages.push("Nenhuma cláusula ou seção foi identificada automaticamente; as fontes citarão só a página.");
  }

  const hasWarnings = pages.some((p) => p.flags.length > 0) || sectionCount === 0;
  const status: QualityStatus = critical ? "falha_critica" : hasWarnings ? "apto_com_ressalvas" : "apto";
  if (critical) summary.messages.unshift("Falha crítica: o documento não pode ser aprovado como está.");
  return { status, summary };
}
