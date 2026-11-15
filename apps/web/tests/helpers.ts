import { eq } from "drizzle-orm";
import { getDb, users } from "@paluama/db";
import { getAuth } from "@/lib/server/auth";
import { acceptInvitation, createUserWithInvitation, type Actor, type UserInput } from "@/lib/server/users";
import { sentEmails } from "./setup";

export const BASE = "http://localhost:3000";
export const STRONG_PASSWORD = "senha forte de teste 2026";

let ipCounter = 1;
/** IP diferente a cada chamada, para os testes não esbarrarem no limitador por IP. */
export function nextIp() {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

export async function callAuth(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    cookie?: string;
    ip?: string;
    origin?: string;
    /** Cabeçalho que o navegador envia indicando de onde veio a requisição. */
    fetchSite?: "same-origin" | "cross-site";
  } = {},
) {
  const headers = new Headers({
    "content-type": "application/json",
    origin: init.origin ?? BASE,
    "x-forwarded-for": init.ip ?? nextIp(),
    "user-agent": "vitest",
  });
  if (init.cookie) headers.set("cookie", init.cookie);
  headers.set("sec-fetch-site", init.fetchSite ?? "same-origin");
  headers.set("sec-fetch-mode", "cors");
  headers.set("sec-fetch-dest", "empty");
  const response = await getAuth().handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
    }),
  );
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, json: json as Record<string, unknown> | null, headers: response.headers };
}

/** Converte os Set-Cookie da resposta em um cabeçalho Cookie para a próxima requisição. */
export function cookieFrom(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");
}

/** Cria o primeiro administrador diretamente no banco (como o script de instalação faz). */
export async function seedAdmin(email = "admin@paluama.com.br"): Promise<Actor> {
  const [admin] = await getDb()
    .insert(users)
    .values({ name: "Administradora Teste", email, role: "administrador", status: "ativo" })
    .returning();
  return { id: admin.id, role: admin.role };
}

export function tokenFromLastEmail(param = "token"): string {
  const mail = sentEmails.at(-1);
  if (!mail) throw new Error("Nenhum e-mail enviado");
  const match = mail.text.match(new RegExp(`[?&]${param}=([^\\s&]+)`));
  if (!match) throw new Error("Token não encontrado no e-mail");
  return decodeURIComponent(match[1]);
}

/** Cria um usuário com senha definida (fluxo completo de convite). */
export async function createActiveUser(actor: Actor, input: Partial<UserInput> = {}, password = STRONG_PASSWORD) {
  const email = input.email ?? `pessoa${Math.random().toString(36).slice(2, 8)}@paluama.com.br`;
  const result = await createUserWithInvitation(
    { name: input.name ?? "Pessoa de Teste", email, department: input.department, role: input.role ?? "funcionario" },
    actor,
  );
  await acceptInvitation(tokenFromLastEmail(), password);
  const user = await getDb().query.users.findFirst({ where: eq(users.id, result.userId) });
  return { ...user!, password };
}

export async function signIn(email: string, password: string, ip?: string) {
  return callAuth("/sign-in/email", { body: { email, password }, ip });
}
