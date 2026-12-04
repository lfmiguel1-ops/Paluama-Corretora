import { Readable } from "node:stream";
import { openOriginal } from "@paluama/core/storage";
import { versionForDownload } from "@/lib/server/library/documents";
import { getCurrentUser } from "@/lib/server/session";

/**
 * Entrega o PDF original somente a usuários logados com permissão.
 * Não existe endereço público para os arquivos.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Faça login para abrir o documento.", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Não encontrado.", { status: 404 });
  const access = await versionForDownload(id, user.role);
  if (!access) return new Response("Documento não encontrado ou não disponível para o seu perfil.", { status: 404 });
  if ("blocked" in access) return new Response(access.blocked, { status: 409, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const { version } = access;

  const stream = Readable.toWeb(openOriginal(version.storageKey)) as ReadableStream;
  const filename = version.originalFilename.replace(/[^\w.\- ]+/g, "_");
  return new Response(stream, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(version.fileSize),
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
