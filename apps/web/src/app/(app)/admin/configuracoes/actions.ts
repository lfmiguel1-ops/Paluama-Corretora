"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { saveAiSettings, saveRetentionSettings, sendTestEmail, SettingsError } from "@/lib/server/admin-settings";
import { clientIpFromHeaders } from "@/lib/server/request-info";
import { requirePermission } from "@/lib/server/session";

interface State {
  error?: string;
  success?: string;
}

async function actor() {
  const user = await requirePermission("settings.manage");
  return { id: user.id, role: user.role, email: user.email, ipAddress: clientIpFromHeaders(await headers()) };
}

async function guard(fn: () => Promise<string>): Promise<State> {
  try {
    const success = await fn();
    revalidatePath("/admin/configuracoes");
    return { success };
  } catch (error) {
    if (error instanceof SettingsError) return { error: error.message };
    throw error;
  }
}

export async function saveAiAction(_prev: State, f: FormData): Promise<State> {
  const a = await actor();
  return guard(async () => {
    await saveAiSettings(Object.fromEntries(f.entries()), a);
    return "Parâmetros da IA salvos. Valem a partir da próxima consulta.";
  });
}

export async function saveRetentionAction(_prev: State, f: FormData): Promise<State> {
  const a = await actor();
  return guard(async () => {
    await saveRetentionSettings(Object.fromEntries(f.entries()), a);
    return "Prazos de guarda salvos. A limpeza roda todo dia às 3h30.";
  });
}

export async function testEmailAction(): Promise<State> {
  const a = await actor();
  return guard(async () => {
    await sendTestEmail(a);
    return `E-mail de teste enviado para ${a.email}. Confira a caixa de entrada (e o spam).`;
  });
}
