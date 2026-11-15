/**
 * Chamadas às ferramentas livres de PDF instaladas no servidor:
 *   qpdf (integridade, senha, conteúdo ativo), poppler (pdfinfo, pdftotext, pdftoppm)
 *   e Tesseract (OCR em português, com nível de confiança por página).
 * Toda chamada tem limite de tempo e recebe os argumentos separados (sem shell).
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(
  cmd: string,
  args: string[],
  timeoutMs = 120_000,
  extraEnv: Record<string, string> = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const options = { timeout: timeoutMs, maxBuffer: 200 * 1024 * 1024, encoding: "utf8" as const, env: { ...process.env, ...extraEnv } };
    execFile(cmd, args, options, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(new Error(`Falha ao executar ${cmd}: ${error.message}`));
        return;
      }
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
  });
}

export class PdfRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfRejectedError";
  }
}

/** Integridade estrutural. qpdf: 0 = ok, 3 = avisos (aceito), 2 = erros. */
export async function checkIntegrity(file: string): Promise<{ warnings: boolean }> {
  const { code, stderr } = await run("qpdf", ["--check", file]);
  if (code === 2) {
    console.warn("[pdf] qpdf --check:", stderr.slice(0, 500));
    throw new PdfRejectedError("O arquivo PDF está corrompido ou incompleto. Gere o PDF novamente e reenvie.");
  }
  return { warnings: code === 3 };
}

/** qpdf --requires-password: 0 = exige senha, 2 = sem criptografia, 3 = criptografado sem senha de abertura. */
export async function checkPassword(file: string): Promise<{ restricted: boolean }> {
  const { code } = await run("qpdf", ["--requires-password", file]);
  if (code === 0) {
    throw new PdfRejectedError("O PDF está protegido por senha. Envie uma versão sem senha.");
  }
  return { restricted: code === 3 };
}

const ACTIVE_CONTENT = ["/JavaScript", "/JS", "/Launch", "/EmbeddedFiles", "/EmbeddedFile", "/RichMedia"];

/**
 * Procura conteúdo ativo (scripts, programas embutidos, anexos). O PDF é antes
 * "descompactado" pelo qpdf para que nada fique escondido dentro de fluxos comprimidos.
 */
export async function checkActiveContent(file: string, workDir: string): Promise<void> {
  const out = path.join(workDir, "descompactado.pdf");
  const { code } = await run(
    "qpdf",
    ["--qdf", "--object-streams=disable", "--decrypt", file, out],
    180_000,
  );
  if (code === 2) throw new PdfRejectedError("Não foi possível ler a estrutura interna do PDF.");
  const content = (await readFile(out)).toString("latin1");
  await rm(out, { force: true });
  const found = ACTIVE_CONTENT.filter((marker) => new RegExp(`${marker.replace("/", "\\/")}(?![A-Za-z])`).test(content));
  if (found.length > 0) {
    throw new PdfRejectedError(
      "O PDF contém conteúdo ativo (scripts ou arquivos embutidos), que não é aceito por segurança. " +
        "Use a opção \"Imprimir como PDF\" para gerar uma cópia limpa.",
    );
  }
}

export async function countPages(file: string): Promise<number> {
  const { code, stdout } = await run("pdfinfo", [file]);
  const match = stdout.match(/^Pages:\s+(\d+)/m);
  if (code !== 0 || !match) throw new PdfRejectedError("Não foi possível contar as páginas do PDF.");
  return Number(match[1]);
}

/** Texto digital de todas as páginas, mantendo o layout (colunas de tabelas). */
export async function extractDigitalText(file: string, pageCount: number): Promise<string[]> {
  const { code, stdout } = await run("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"], 300_000);
  if (code !== 0) return Array.from({ length: pageCount }, () => "");
  const pages = stdout.split("\f");
  return Array.from({ length: pageCount }, (_, i) => pages[i] ?? "");
}

export interface OcrResult {
  text: string;
  /** Confiança média das palavras (0–100) ou null se nada foi reconhecido. */
  confidence: number | null;
}

function ocrCommand(): { cmd: string; prefix: string[] } {
  const configured = process.env.TESSERACT_CMD?.trim();
  if (!configured) return { cmd: "tesseract", prefix: [] };
  const [cmd, ...prefix] = configured.split(/\s+/);
  return { cmd, prefix };
}

/** OCR de uma página: renderiza a 300 DPI e passa pelo Tesseract em português. */
export async function ocrPage(file: string, pageNumber: number, workDir: string): Promise<OcrResult> {
  const base = path.join(workDir, `pagina-${pageNumber}`);
  const render = await run(
    "pdftoppm",
    ["-r", "300", "-gray", "-png", "-singlefile", "-f", String(pageNumber), "-l", String(pageNumber), file, base],
    180_000,
  );
  if (render.code !== 0) return { text: "", confidence: null };
  const image = `${base}.png`;
  try {
    const { cmd, prefix } = ocrCommand();
    // --psm 1: detecta orientação e blocos automaticamente (páginas giradas são corrigidas).
    // Um núcleo por página: as páginas já são processadas em paralelo, e o paralelismo interno
    // do Tesseract (OpenMP) chega a deixá-lo 100x mais lento quando compete com outras páginas.
    const { code, stdout } = await run(cmd, [...prefix, image, "stdout", "-l", "por", "--psm", "1", "tsv"], 300_000, {
      OMP_THREAD_LIMIT: "1",
    });
    if (code !== 0) return { text: "", confidence: null };
    return parseTesseractTsv(stdout);
  } finally {
    await rm(image, { force: true });
  }
}

/** Converte a saída TSV do Tesseract em texto (linha a linha) e confiança média. */
export function parseTesseractTsv(tsv: string): OcrResult {
  const lines = new Map<string, string[]>();
  const order: string[] = [];
  let confSum = 0;
  let confCount = 0;
  for (const row of tsv.split("\n").slice(1)) {
    const cols = row.split("\t");
    if (cols.length < 12 || cols[0] !== "5") continue;
    const word = cols[11]?.trim();
    const conf = Number(cols[10]);
    if (!word) continue;
    const key = `${cols[2]}-${cols[3]}-${cols[4]}`; // bloco-parágrafo-linha
    if (!lines.has(key)) {
      lines.set(key, []);
      order.push(key);
    }
    lines.get(key)!.push(word);
    if (conf >= 0) {
      confSum += conf;
      confCount += 1;
    }
  }
  let text = "";
  let previousBlock = "";
  for (const key of order) {
    const block = key.split("-").slice(0, 2).join("-");
    if (text && block !== previousBlock) text += "\n";
    text += `${lines.get(key)!.join(" ")}\n`;
    previousBlock = block;
  }
  return { text: text.trim(), confidence: confCount ? Math.round((confSum / confCount) * 10) / 10 : null };
}

export async function withWorkDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "paluama-pdf-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
