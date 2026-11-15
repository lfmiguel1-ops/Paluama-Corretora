"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { writeAudit } from "@/lib/server/audit";
import { getAuth } from "@/lib/server/auth";
import { clientIpFromHeaders } from "@/lib/server/request-info";
import { getCurrentUser } from "@/lib/server/session";

export async function signOutAction() {
  const h = await headers();
  const user = await getCurrentUser();
  await getAuth().api.signOut({ headers: h });
  if (user) await writeAudit({ action: "auth.logout", actorUserId: user.id, ipAddress: clientIpFromHeaders(h) });
  redirect("/entrar?aviso=saiu");
}
