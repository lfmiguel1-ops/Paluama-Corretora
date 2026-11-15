/**
 * Formatação de uma resposta com as fontes, para copiar, enviar por e-mail e imprimir.
 * Usado no navegador e no servidor (sem dependências de servidor).
 */
import { DOCUMENT_TYPE_LABELS, VALIDITY_LABELS } from "@paluama/core/labels";

export interface AnswerSourceView {
  label: string;
  versionId: string | null;
  insurerName: string;
  productNames: string | null;
  documentTitle: string;
  documentType: string;
  versionLabel: string;
  validityStatus: string;
  pageStart: number;
  pageEnd: number;
  printedPageStart: string | null;
  sectionTitle: string | null;
  excerpt: string;
}

export const AI_DISCLAIMER =
  "Conteúdo gerado por IA com base nos documentos identificados. Valide antes de fundamentar uma decisão contratual.";

export function documentTypeLabel(type: string): string {
  return DOCUMENT_TYPE_LABELS[type as keyof typeof DOCUMENT_TYPE_LABELS] ?? type;
}

export function validityLabel(status: string): string {
  return VALIDITY_LABELS[status as keyof typeof VALIDITY_LABELS] ?? status;
}

export function pageLabel(s: Pick<AnswerSourceView, "pageStart" | "pageEnd" | "printedPageStart">): string {
  const pages = s.pageStart === s.pageEnd ? `pág. ${s.pageStart}` : `págs. ${s.pageStart} a ${s.pageEnd}`;
  const printed = s.printedPageStart && s.printedPageStart !== String(s.pageStart) ? ` (impressa: ${s.printedPageStart})` : "";
  return `${pages} do PDF${printed}`;
}

/** Uma linha de referência completa: seguradora, produto, documento, versão, vigência, página e seção. */
export function sourceLine(s: AnswerSourceView): string {
  const product = s.productNames ? ` · ${s.productNames}` : "";
  const section = s.sectionTitle ? ` · ${s.sectionTitle}` : " · seção não identificada";
  return `[${s.label}] ${s.insurerName}${product} — ${documentTypeLabel(s.documentType)}: ${s.documentTitle} (versão ${s.versionLabel}, ${validityLabel(s.validityStatus)}) — ${pageLabel(s)}${section}`;
}

export interface FormattedAnswerInput {
  question: string;
  text: string;
  sources: AnswerSourceView[];
  createdAt?: Date | string | null;
}

const dateFormat = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

/** Texto completo (com fontes e aviso), pronto para colar em e-mail, WhatsApp ou documento. */
export function answerAsPlainText({ question, text, sources, createdAt }: FormattedAnswerInput): string {
  const lines = ["Central de Inteligência em Seguros — Paluama"];
  if (createdAt) lines.push(`Consulta de ${dateFormat.format(new Date(createdAt))}`);
  lines.push("", `Pergunta: ${question}`, "", "Resposta:", text.trim());
  if (sources.length) {
    lines.push("", "Fontes:");
    for (const s of sources) lines.push(`- ${sourceLine(s)}`);
  }
  lines.push("", AI_DISCLAIMER);
  return lines.join("\n");
}
