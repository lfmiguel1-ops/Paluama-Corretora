/** Nomes em português para os códigos usados na biblioteca. */
import type {
  ApprovalStatus,
  DocumentType,
  PageFlag,
  ProcessingStatus,
  QualityStatus,
  ValidityStatus,
} from "@paluama/db";

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  condicoes_gerais: "Condições gerais",
  condicoes_especiais: "Condições especiais",
  condicoes_particulares: "Condições particulares",
  manual_tecnico: "Manual técnico",
  clausula_adicional: "Cláusula adicional",
  endosso_padronizado: "Endosso padronizado",
  tabela_coberturas: "Tabela de coberturas",
  complementar: "Documento complementar",
};

export const PROCESSING_LABELS: Record<ProcessingStatus, string> = {
  recebido: "Recebido",
  em_processamento: "Em processamento",
  processado: "Processado",
  erro: "Erro de processamento",
};

export const APPROVAL_LABELS: Record<ApprovalStatus, string> = {
  aguardando_revisao: "Ainda fora da consulta",
  aprovado: "Na consulta",
  rejeitado: "Removido da consulta",
};

export const VALIDITY_LABELS: Record<ValidityStatus, string> = {
  nao_confirmada: "Vigência não confirmada",
  vigente: "Vigente",
  historico: "Histórico",
};

export const QUALITY_LABELS: Record<QualityStatus, string> = {
  apto: "Apto",
  apto_com_ressalvas: "Apto com ressalvas",
  falha_critica: "Falha crítica",
};

export const PAGE_FLAG_LABELS: Record<PageFlag, string> = {
  pagina_vazia: "Página sem texto",
  ocr_baixa_confianca: "OCR com baixa confiança",
  ocr_critico: "OCR muito ruim (revisar a página original)",
  possivel_tabela: "Possível tabela: conferir colunas e valores",
  valores_baixa_confianca: "Valores (R$ ou %) lidos com baixa confiança",
  texto_ruidoso: "Texto com muitos caracteres estranhos",
};
