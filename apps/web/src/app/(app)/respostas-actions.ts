"use server";

import { headers } from "next/headers";
import { AnswerError, emailAnswer, revokeShare, shareAnswer } from "@/lib/server/answers";
import { clientIpFromHeaders } from "@/lib/server/request-info";
import { requirePermission } from "@/lib/server/session";

async function actor() {
  const user = await requirePermission("search.use");
  return { id: user.id, role: user.role, name: user.name, ipAddress: clientIpFromHeaders(await headers()) };
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function guard<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (error) {
    if (error instanceof AnswerError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function shareAnswerAction(messageId: string) {
  const a = await actor();
  return guard(async () => ({ shareId: await shareAnswer(messageId, a) }));
}

export async function revokeShareAction(shareId: string) {
  const a = await actor();
  return guard(async () => {
    await revokeShare(shareId, a);
    return {};
  });
}

export async function emailAnswerAction(messageId: string, input: { recipients: string; subject: string; note: string }) {
  const a = await actor();
  return guard(() => emailAnswer(messageId, input, a));
}
