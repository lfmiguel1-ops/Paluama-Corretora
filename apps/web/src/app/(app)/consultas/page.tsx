import type { Metadata } from "next";
import Link from "next/link";
import { Card, Input, PageHeader, Select } from "@/components/ui";
import { consultOptions } from "@/lib/server/ai/options";
import { requirePermission } from "@/lib/server/session";
import { listTeamAnswers } from "@/lib/server/team-answers";
import { formatDateTime } from "../admin/usuarios/user-badges";
import { ConsultasTabs } from "@/app/(app)/consultas-tabs";


export const metadata: Metadata = { title: "Consultas da equipe" };

const PERIODS = [
  ["", "Qualquer data"],
  ["30", "Últimos 30 dias"],
  ["90", "Últimos 90 dias"],
  ["365", "Último ano"],
] as const;

export default async function TeamAnswersPage({ searchParams }: { searchParams: Promise<{ ramo?: string; seguradora?: string; busca?: string; dias?: string }> }) {
  const user = await requirePermission("search.use");
  const { ramo = "", seguradora = "", busca = "", dias = "" } = await searchParams;
  const [options, rows] = await Promise.all([
    consultOptions(),
    listTeamAnswers({ id: user.id, role: user.role }, { lineId: ramo || undefined, insurerId: seguradora || undefined, busca, dias: Number(dias) || undefined }),
  ]);
  const insurers = [...new Map(Object.values(options.insurersByLine).flat().map((i) => [i.id, i])).values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return (
    <>
      <PageHeader
        title="Consultas da equipe"
        description="Respostas com fontes já dadas pela IA a colegas (sem o nome de quem perguntou). Reaproveitar uma resposta não tem custo; se a biblioteca mudou, pergunte de novo."
      />
      <ConsultasTabs current="equipe" />
      <Card>
        <form className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]" role="search">
          <div>
            <label className="sr-only" htmlFor="busca">Buscar</label>
            <Input id="busca" name="busca" defaultValue={busca} placeholder="Palavras da pergunta" />
          </div>
          <Select name="ramo" defaultValue={ramo} aria-label="Ramo">
            <option value="">Todos os ramos</option>
            {options.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
          <Select name="seguradora" defaultValue={seguradora} aria-label="Seguradora">
            <option value="">Todas as seguradoras</option>
            {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </Select>
          <Select name="dias" defaultValue={dias} aria-label="Período">
            {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <button type="submit" className="min-h-10 rounded-md border border-border px-4 text-sm hover:bg-background">Filtrar</button>
        </form>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">Nenhuma consulta encontrada.</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.messageId} className="py-3">
                <Link href={`/consultas/${r.messageId}`} className="font-medium text-brand-900 hover:text-brand-700 hover:underline">{r.question}</Link>
                <p className="text-xs text-muted">
                  {formatDateTime(r.createdAt)}
                  {r.lineName ? ` · ${r.lineName}` : ""} · {r.mode}
                  {r.insurers.length ? ` · ${r.insurers.join(", ")}` : ""}
                  {r.referenceDate ? ` · contratação em ${r.referenceDate.split("-").reverse().join("/")}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
