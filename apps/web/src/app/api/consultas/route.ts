import { ConsultError, runConsult, type ConsultEvent } from "@/lib/server/ai/consult";
import { getCurrentUser } from "@/lib/server/session";
import { can } from "@/lib/shared/permissions";

/**
 * Consulta com IA. Responde em "tempo real": uma linha JSON por evento (início, status, texto, fim).
 * Exige login, perfil com permissão de consulta e chamada vinda do próprio site (proteção CSRF).
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Faça login novamente." }, { status: 401 });
  if (!can(user.role, "search.use")) return Response.json({ error: "Sem permissão para consultar." }, { status: 403 });

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Requisição inválida." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: ConsultEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // a pessoa fechou a página; nada a fazer
        }
      };
      try {
        await runConsult({ id: user.id, role: user.role }, input as never, emit, request.signal);
      } catch (error) {
        if (error instanceof ConsultError) emit({ type: "erro", message: error.message });
        else {
          console.error("[consulta]", error);
          emit({ type: "erro", message: "Ocorreu um erro inesperado. Tente novamente." });
        }
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      // Evita que proxies (Nginx) segurem a resposta até o fim.
      "X-Accel-Buffering": "no",
    },
  });
}
