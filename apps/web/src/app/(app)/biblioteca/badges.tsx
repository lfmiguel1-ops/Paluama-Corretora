import type { ApprovalStatus, ProcessingStatus, QualityStatus, ValidityStatus } from "@paluama/db";
import { APPROVAL_LABELS, PROCESSING_LABELS, QUALITY_LABELS, VALIDITY_LABELS } from "@paluama/core/labels";
import { Badge } from "@/components/ui";

export function ProcessingBadge({ status }: { status: ProcessingStatus }) {
  const color = status === "processado" ? "green" : status === "erro" ? "red" : "amber";
  return <Badge color={color}>{PROCESSING_LABELS[status]}</Badge>;
}

export function ApprovalBadge({ status }: { status: ApprovalStatus }) {
  const color = status === "aprovado" ? "green" : status === "rejeitado" ? "red" : "amber";
  return <Badge color={color}>{APPROVAL_LABELS[status]}</Badge>;
}

export function ValidityBadge({ status }: { status: ValidityStatus }) {
  const color = status === "vigente" ? "green" : status === "historico" ? "gray" : "amber";
  return <Badge color={color}>{VALIDITY_LABELS[status]}</Badge>;
}

export function QualityBadge({ status }: { status: QualityStatus | null }) {
  if (!status) return <Badge color="gray">Qualidade: aguardando</Badge>;
  const color = status === "apto" ? "green" : status === "falha_critica" ? "red" : "amber";
  return <Badge color={color}>{QUALITY_LABELS[status]}</Badge>;
}

const dateOnly = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" });
export function formatDate(value: string | null | undefined) {
  return value ? dateOnly.format(new Date(`${value}T00:00:00Z`)) : "—";
}

export function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
