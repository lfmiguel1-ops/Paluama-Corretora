import { getAuth } from "@/lib/server/auth";

/** Rotas de autenticação (login, logout, troca e recuperação de senha). */
export async function GET(request: Request) {
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  return getAuth().handler(request);
}
