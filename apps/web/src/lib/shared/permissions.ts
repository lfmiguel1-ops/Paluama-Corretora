/**
 * Perfis e permissões. Este arquivo é a fonte única de verdade: o servidor
 * sempre confere a permissão antes de executar qualquer ação, e a interface
 * usa as mesmas regras apenas para esconder botões.
 */
export const ROLES = ["administrador", "gestor_documental", "funcionario"] as const;
export type Role = (typeof ROLES)[number];

export const STATUSES = ["ativo", "suspenso", "inativo"] as const;
export type Status = (typeof STATUSES)[number];

export const PERMISSIONS = [
  "search.use", // consultar documentos e usar o agente de IA
  "documents.submit", // anexar um PDF para a biblioteca (fica aguardando o coordenador)
  "documents.manage", // cadastrar seguradoras, produtos e documentos
  "documents.approve", // aprovar documentos para consulta
  "users.manage", // cadastrar e gerenciar funcionários
  "settings.manage", // parâmetros do sistema, modelo de IA, SMTP
  "reports.view", // relatórios de uso e custos
  "audit.view", // trilha de auditoria
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  administrador: PERMISSIONS,
  gestor_documental: ["search.use", "documents.submit", "documents.manage", "documents.approve", "reports.view"],
  funcionario: ["search.use", "documents.submit"],
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function can(role: string | null | undefined, permission: Permission): boolean {
  if (!isRole(role)) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

export const ROLE_LABELS: Record<Role, string> = {
  administrador: "Administrador",
  gestor_documental: "Gestor documental",
  funcionario: "Funcionário",
};

export const STATUS_LABELS: Record<Status, string> = {
  ativo: "Ativo",
  suspenso: "Suspenso",
  inativo: "Inativo",
};
