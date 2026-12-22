import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card, Input, PageHeader } from "@/components/ui";
import { listHistory } from "@/lib/server/answers";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../admin/usuarios/user-badges";
import { ConsultasTabs } from "@/app/(app)/consultas-tabs";


export const metadata: Metadata = { title: "Minhas consultas" };

const STATUS: Record<string, { label: string; color: "green" | "amber" | "red" | "gray" }> = {
  concluida: { label: "Respondida", color: "green" },
  sem_evidencia: { label: "Sem evidência", color: "amber" },
  sem_ia: { label: "Somente trechos", color: "gray" },
  erro: { label: "Erro", color: "red" },
};

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ busca?: string }> }) {
  const user = await requirePermission("search.use");
  const { busca = "" } = await searchParams;
  const rows = await listHistory(user.id, busca);
  return (
    <>
      <PageHeader title="Minhas consultas" description="Seu histórico pessoal. Só você vê esta lista; para mostrar uma resposta a um colega, use o link interno." />
      <ConsultasTabs current="minhas" />
      <Card>
        <form className="mb-4 flex gap-3" role="search">
          <label className="sr-only" htmlFor="busca">Buscar</label>
          <Input id="busca" name="busca" defaultValue={busca} placeholder="Buscar nas perguntas" className="max-w-md" />
          <button type="submit" className="rounded-md border border-border px-4 text-sm hover:bg-background">Buscar</button>
        </form>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{busca ? "Nenhuma consulta encontrada." : "Você ainda não fez consultas."}</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const st = STATUS[r.status ?? ""] ?? { label: "Em andamento", color: "gray" as const };
              return (
                <li key={r.conversationId} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    {r.messageId ? (
                      <Link href={`/historico/${r.messageId}`} className="font-medium text-brand-900 hover:text-brand-700 hover:underline">{r.question}</Link>
                    ) : (
                      <span className="font-medium">{r.question}</span>
                    )}
                    <p className="text-xs text-muted">{formatDateTime(r.createdAt)}{r.lineName ? ` · ${r.lineName}` : ""}</p>
                  </div>
                  <Badge color={st.color}>{st.label}</Badge>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
