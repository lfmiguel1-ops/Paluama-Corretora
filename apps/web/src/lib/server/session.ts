import "server-only";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb, users } from "@paluama/db";
import { can, isRole, type Permission, type Role, type Status } from "@/lib/shared/permissions";
import { getAuth } from "./auth";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: Status;
  department: string | null;
}

/**
 * Camada de acesso a dados (DAL) da sessão: lê o cookie, valida a sessão no banco
 * e busca o usuário atualizado (perfil e situação nunca vêm do navegador).
 * `cache` garante uma única consulta por requisição.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const record = await getDb().query.users.findFirst({ where: eq(users.id, session.user.id) });
  if (!record || record.status !== "ativo" || !isRole(record.role)) return null;
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role,
    status: record.status,
    department: record.department,
  };
});

/** Exige usuário autenticado; caso contrário, envia para a tela de login. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/entrar");
  return user;
}

/** Exige uma permissão específica; sem ela, mostra a página de acesso negado. */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) redirect("/acesso-negado");
  return user;
}
