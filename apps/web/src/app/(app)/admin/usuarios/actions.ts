"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientIpFromHeaders, userAgentFromHeaders } from "@/lib/server/request-info";
import { requirePermission } from "@/lib/server/session";
import {
  createUserWithInvitation,
  importUsersFromCsv,
  resendInvitation,
  setUserStatus,
  updateUser,
  UserManagementError,
  type Actor,
  type CsvImportRow,
} from "@/lib/server/users";
import { isRole, STATUSES, type Status } from "@/lib/shared/permissions";

/** Cada ação confere novamente a permissão no servidor, independentemente da tela. */
async function currentActor(): Promise<Actor> {
  const user = await requirePermission("users.manage");
  const h = await headers();
  return { id: user.id, role: user.role, ipAddress: clientIpFromHeaders(h), userAgent: userAgentFromHeaders(h) };
}

export interface UserFormState {
  error?: string;
  success?: string;
  /** Link do convite, exibido somente quando o e-mail não pôde ser enviado. */
  invitationUrl?: string;
}

function readUserForm(formData: FormData) {
  const role = String(formData.get("role") ?? "");
  return {
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    department: String(formData.get("department") ?? ""),
    role: isRole(role) ? role : ("" as never),
  };
}

export async function createUserAction(_prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const actor = await currentActor();
  let result;
  try {
    result = await createUserWithInvitation(readUserForm(formData), actor);
  } catch (error) {
    if (error instanceof UserManagementError) return { error: error.message };
    throw error;
  }
  revalidatePath("/admin/usuarios");
  if (!result.emailSent) {
    return {
      success: "Usuário cadastrado, mas o e-mail do convite não pôde ser enviado.",
      invitationUrl: result.invitationUrl,
    };
  }
  redirect(`/admin/usuarios/${result.userId}?aviso=convite`);
}

export async function updateUserAction(userId: string, _prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const actor = await currentActor();
  const { name, department, role } = readUserForm(formData);
  try {
    await updateUser(userId, { name, department, role }, actor);
  } catch (error) {
    if (error instanceof UserManagementError) return { error: error.message };
    throw error;
  }
  revalidatePath("/admin/usuarios");
  revalidatePath(`/admin/usuarios/${userId}`);
  return { success: "Dados atualizados." };
}

export async function setStatusAction(userId: string, _prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const actor = await currentActor();
  const status = String(formData.get("status") ?? "");
  if (!(STATUSES as readonly string[]).includes(status)) return { error: "Situação inválida." };
  try {
    await setUserStatus(userId, status as Status, actor);
  } catch (error) {
    if (error instanceof UserManagementError) return { error: error.message };
    throw error;
  }
  revalidatePath("/admin/usuarios");
  revalidatePath(`/admin/usuarios/${userId}`);
  const messages: Record<Status, string> = {
    ativo: "Acesso reativado.",
    suspenso: "Usuário suspenso. As sessões abertas foram encerradas.",
    inativo: "Usuário inativado. As sessões abertas foram encerradas.",
  };
  return { success: messages[status as Status] };
}

// O segundo parâmetro (estado anterior) é exigido pelo useActionState, mas não é usado aqui.
export async function resendInvitationAction(userId: string): Promise<UserFormState> {
  const actor = await currentActor();
  try {
    const result = await resendInvitation(userId, actor);
    return result.emailSent
      ? { success: "Novo convite enviado. O link anterior deixou de valer." }
      : {
          success: "Novo convite gerado, mas o e-mail não pôde ser enviado.",
          invitationUrl: result.invitationUrl,
        };
  } catch (error) {
    if (error instanceof UserManagementError) return { error: error.message };
    throw error;
  }
}

export interface ImportState {
  error?: string;
  results?: CsvImportRow[];
}

const MAX_CSV_BYTES = 1024 * 1024;

export async function importCsvAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const actor = await currentActor();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Selecione um arquivo CSV." };
  if (file.size > MAX_CSV_BYTES) return { error: "O arquivo passa de 1 MB. Divida em partes menores." };
  if (!/\.(csv|txt)$/i.test(file.name)) return { error: "Envie um arquivo com extensão .csv." };
  try {
    const results = await importUsersFromCsv(await file.text(), actor);
    revalidatePath("/admin/usuarios");
    return { results };
  } catch (error) {
    if (error instanceof UserManagementError) return { error: error.message };
    throw error;
  }
}
