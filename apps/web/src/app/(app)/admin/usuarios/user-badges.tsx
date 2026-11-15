import { Badge } from "@/components/ui";
import { ROLE_LABELS, STATUS_LABELS, type Role, type Status } from "@/lib/shared/permissions";

export function StatusBadge({ status, pendingInvitation }: { status: Status; pendingInvitation?: boolean }) {
  if (status === "ativo" && pendingInvitation) return <Badge color="amber">Convite pendente</Badge>;
  const color = status === "ativo" ? "green" : status === "suspenso" ? "red" : "gray";
  return <Badge color={color}>{STATUS_LABELS[status]}</Badge>;
}

export function RoleBadge({ role }: { role: Role }) {
  return <Badge color={role === "administrador" ? "blue" : "gray"}>{ROLE_LABELS[role]}</Badge>;
}

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export function formatDateTime(value: Date | null | undefined) {
  return value ? dateFormat.format(value) : "—";
}
