"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIpFromHeaders } from "@/lib/server/request-info";
import { acceptInvitation, UserManagementError } from "@/lib/server/users";

export interface AcceptInvitationState {
  error?: string;
}

export async function acceptInvitationAction(
  _prev: AcceptInvitationState,
  formData: FormData,
): Promise<AcceptInvitationState> {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password !== confirm) return { error: "As senhas não conferem." };
  try {
    await acceptInvitation(token, password, { ipAddress: clientIpFromHeaders(await headers()) });
  } catch (error) {
    if (error instanceof UserManagementError) return { error: error.message };
    throw error;
  }
  redirect("/entrar?aviso=convite");
}
