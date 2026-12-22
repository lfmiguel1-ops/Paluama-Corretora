import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { buildReports } from "@/lib/server/reports";
import { requirePermission } from "@/lib/server/session";
import { ConfigTabs } from "@/app/(app)/config-tabs";


export const metadata: Metadata = { title: "Relatórios" };

const PERIODS = [7, 30, 90, 365] as const;
const OPERATIONS: Record<string, string> = { resposta: "Respostas", analise_pergunta: "Análise da pergunta" };

const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
const num = (v: number) => v.toLocaleString("pt-BR");
const date = (d: Date | string) =>
  new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: "warning" | "danger" }) {
  const color = tone === "danger" ? "text-red-700" : tone === "warning" ? "text-amber-700" : "text-brand-900";
  return (
    <div className="rounded-md border border-border p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${color}`}>{typeof value === "number" ? num(value) : value}</div>
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: Array<Array<React.ReactNode>>; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            {head.map((h, i) => <th key={h} className={`py-2 pr-3 font-medium ${i > 0 ? "text-right" : ""}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-border/60 last:border-0">
              {r.map((c, j) => <td key={j} className={`py-2 pr-3 align-top ${j > 0 ? "text-right tabular-nums" : ""}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  const user = await requirePermission("reports.view");
  const { periodo } = await searchParams;
  const days = PERIODS.find((p) => String(p) === periodo) ?? 30;
  const r = await buildReports(user.role, days);
  const f = r.feedback;
  const rated = f.util + f.nao_util + f.incorreta;
  const budgetPct = r.cost.monthlyBudget ? Math.min(100, (r.cost.month / r.cost.monthlyBudget) * 100) : 0;
  const maxDay = Math.max(1, ...r.consults.perDay.map((d) => d.total));

  return (
    <>
      <ConfigTabs current="relatorios" />
      <PageHeader
        title="Relatórios"
        description="Uso da plataforma, situação da biblioteca e custo da IA. As perguntas aparecem sem o nome de quem perguntou."
        actions={
          <nav aria-label="Período" className="flex gap-1 rounded-md border border-border p-1 text-sm">
            {PERIODS.map((p) => (
              <Link
                key={p}
                href={`/admin/relatorios?periodo=${p}`}
                aria-current={p === days ? "page" : undefined}
                className={`rounded px-3 py-1 ${p === days ? "bg-brand-700 text-white" : "hover:bg-brand-50"}`}
              >
                {p === 365 ? "12 meses" : `${p} dias`}
              </Link>
            ))}
          </nav>
        }
      />

      <div className="grid gap-6">
        <Card title="Biblioteca" description="Situação atual (não depende do período).">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Documentos" value={r.library.documents} />
            <Stat label="Com versão aprovada" value={r.library.approved_docs} />
            <Stat label="Aguardando aprovação" value={r.library.pending} tone={r.library.pending ? "warning" : undefined} />
            <Stat label="Em processamento" value={r.library.processing} />
            <Stat label="Erros de processamento" value={r.library.errors} tone={r.library.errors ? "danger" : undefined} />
            <Stat label="Falhas críticas" value={r.library.critical} tone={r.library.critical ? "danger" : undefined} />
            <Stat label="Versões no total" value={r.library.versions} />
            <Stat label="Mudaram na origem" value={r.library.sources_changed} tone={r.library.sources_changed ? "warning" : undefined} />
          </div>
          {r.library.pending || r.library.sources_changed ? (
            <p className="mt-3 text-sm">
              <Link href="/biblioteca" className="text-brand-700 underline">Abrir a biblioteca</Link> para revisar as pendências.
            </p>
          ) : null}
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold">Por seguradora</h3>
              <Table
                head={["Seguradora", "Documentos", "Aprovados", "Pendentes"]}
                rows={r.byInsurer.map((i) => [i.name, num(i.documents), num(i.approved), i.pending ? <Badge key="p" color="amber">{i.pending}</Badge> : "0"])}
                empty="Nenhuma seguradora cadastrada."
              />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Por ramo</h3>
              <Table head={["Ramo", "Documentos", "Aprovados"]} rows={r.byLine.map((l) => [l.name, num(l.documents), num(l.approved)])} empty="Nenhum ramo cadastrado." />
            </div>
          </div>
        </Card>

        <Card title="Consultas" description={`Últimos ${days} dias.`}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat label="Consultas" value={r.consults.total} />
            <Stat label="Respondidas" value={r.consults.answered} />
            <Stat label="Sem resposta nos documentos" value={r.consults.no_evidence} tone={r.consults.no_evidence ? "warning" : undefined} />
            <Stat label="Com erro" value={r.consults.errors} tone={r.consults.errors ? "danger" : undefined} />
            <Stat label="Funcionários que consultaram" value={r.consults.users} />
          </div>
          {r.consults.no_ai ? (
            <p className="mt-3 text-sm text-muted">
              {num(r.consults.no_ai)} {r.consults.no_ai === 1 ? "consulta mostrou" : "consultas mostraram"} só os trechos encontrados, porque a IA não estava disponível.
            </p>
          ) : null}
          {r.consults.perDay.length ? (
            <div className="mt-5" aria-label="Consultas por dia">
              <h3 className="mb-2 text-sm font-semibold">Consultas por dia</h3>
              <div className="flex h-28 items-end gap-1 overflow-x-auto">
                {r.consults.perDay.map((d) => (
                  <div key={d.day} className="flex min-w-6 max-w-12 flex-1 flex-col items-center gap-1" title={`${d.day}: ${d.total}`}>
                    <div className="w-full rounded-t bg-brand-700" style={{ height: `${Math.max(4, (d.total / maxDay) * 88)}px` }} />
                    <span className="text-[10px] text-muted">{d.day}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Perguntas sem resposta" description="Os documentos aprovados não tinham a informação. Indica documentos que faltam na biblioteca ou termos para o glossário.">
            <Table
              head={["Pergunta", "Ramo", "Quando"]}
              rows={r.unanswered.map((u) => [u.question, u.line ?? "—", date(u.created_at)])}
              empty="Nenhuma no período."
            />
          </Card>

          <Card title="Avaliações dos funcionários" description={`Últimos ${days} dias.`}>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Útil" value={f.util} />
              <Stat label="Não útil" value={f.nao_util} tone={f.nao_util ? "warning" : undefined} />
              <Stat label="Incorreta" value={f.incorreta} tone={f.incorreta ? "danger" : undefined} />
            </div>
            {rated ? <p className="mt-2 text-xs text-muted">{Math.round((f.util / rated) * 100)}% das avaliações marcaram a resposta como útil.</p> : null}
            <h3 className="mb-2 mt-5 text-sm font-semibold">Respostas marcadas como incorretas</h3>
            <Table
              head={["Pergunta e comentário", "Quando"]}
              rows={r.wrong.map((w) => [
                <div key="q"><div>{w.question}</div>{w.comment ? <div className="mt-1 text-xs text-muted">“{w.comment}”</div> : null}</div>,
                date(w.created_at),
              ])}
              empty="Nenhuma no período."
            />
          </Card>
        </div>

        <Card title="Consumo e custo da IA" description="Custo estimado a partir dos tokens informados pela Anthropic. A fatura oficial fica no painel da Anthropic.">
          {budgetPct >= 80 ? <div className="mb-4"><Alert tone="warning">O mês já usou {Math.round(budgetPct)}% do teto definido em Configurações.</Alert></div> : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={`Custo nos últimos ${days} dias`} value={usd(r.cost.period)} />
            <Stat label="Custo neste mês" value={usd(r.cost.month)} />
            <Stat label="Teto mensal" value={usd(r.cost.monthlyBudget)} />
            <Stat label="Custo médio por resposta" value={usd(r.cost.perAnsweredQuery)} />
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded bg-border" role="meter" aria-label="Uso do teto mensal" aria-valuenow={Math.round(budgetPct)} aria-valuemin={0} aria-valuemax={100}>
            <div className={`h-full ${budgetPct >= 80 ? "bg-amber-500" : "bg-brand-700"}`} style={{ width: `${budgetPct}%` }} />
          </div>
          <h3 className="mb-2 mt-5 text-sm font-semibold">Por modelo e etapa</h3>
          <Table
            head={["Modelo / etapa", "Chamadas", "Tokens de entrada", "Tokens de saída", "Custo"]}
            rows={r.usage.map((u) => [`${u.model} — ${OPERATIONS[u.operation] ?? u.operation}`, num(u.calls), num(u.input_tokens), num(u.output_tokens), usd(Number(u.cost))])}
            empty="Nenhum uso da IA no período."
          />
        </Card>
      </div>
    </>
  );
}
