import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@paluama/db";
import { can } from "@/lib/shared/permissions";
import { getAiSettings } from "./ai/settings";

/** Relatórios gerenciais. Perguntas aparecem sem o nome de quem perguntou (privacidade). */
export async function buildReports(role: string, periodDays: number) {
  if (!can(role, "reports.view")) throw new Error("Sem permissão");
  const db = getDb();
  const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);
  const monthStart = sql`date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'`;

  const q = async <T>(query: ReturnType<typeof sql>) => (await db.execute(query)).rows as T[];

  const [library] = await q<{
    documents: number; versions: number; approved_docs: number; pending: number; errors: number; critical: number; processing: number; sources_changed: number;
  }>(sql`
    select
      (select count(*)::int from documents) as documents,
      (select count(*)::int from document_versions) as versions,
      (select count(distinct document_id)::int from document_versions where approval_status = 'aprovado') as approved_docs,
      (select count(*)::int from document_versions where approval_status = 'aguardando_revisao' and processing_status = 'processado') as pending,
      (select count(*)::int from document_versions where processing_status = 'erro') as errors,
      (select count(*)::int from document_versions where quality_status = 'falha_critica') as critical,
      (select count(*)::int from document_versions where processing_status in ('recebido','em_processamento')) as processing,
      (select count(*)::int from document_sources where active and last_status = 'alterado') as sources_changed`);

  const byInsurer = await q<{ name: string; documents: number; approved: number; pending: number }>(sql`
    select i.name, count(distinct d.id)::int as documents,
      count(distinct d.id) filter (where dv.approval_status = 'aprovado')::int as approved,
      count(dv.id) filter (where dv.approval_status = 'aguardando_revisao' and dv.processing_status = 'processado')::int as pending
    from insurers i left join documents d on d.insurer_id = i.id left join document_versions dv on dv.document_id = d.id
    group by i.name order by documents desc, i.name limit 50`);

  const byLine = await q<{ name: string; documents: number; approved: number }>(sql`
    select l.name, count(distinct d.id)::int as documents,
      count(distinct d.id) filter (where dv.approval_status = 'aprovado')::int as approved
    from insurance_lines l left join documents d on d.line_id = l.id left join document_versions dv on dv.document_id = d.id
    group by l.name order by documents desc, l.name`);

  const [consults] = await q<{ total: number; answered: number; no_evidence: number; errors: number; no_ai: number; users: number }>(sql`
    select count(*)::int as total,
      count(*) filter (where m.status = 'concluida')::int as answered,
      count(*) filter (where m.status = 'sem_evidencia')::int as no_evidence,
      count(*) filter (where m.status = 'erro')::int as errors,
      count(*) filter (where m.status = 'sem_ia')::int as no_ai,
      count(distinct c.user_id)::int as users
    from messages m join conversations c on c.id = m.conversation_id
    where m.role = 'assistant' and m.created_at >= ${since}`);

  const perDay = await q<{ day: string; total: number }>(sql`
    select to_char(date_trunc('day', m.created_at at time zone 'America/Sao_Paulo'), 'DD/MM') as day, count(*)::int as total
    from messages m where m.role = 'assistant' and m.created_at >= ${since}
    group by date_trunc('day', m.created_at at time zone 'America/Sao_Paulo') order by date_trunc('day', m.created_at at time zone 'America/Sao_Paulo')`);

  const unanswered = await q<{ question: string; line: string | null; created_at: Date }>(sql`
    select c.title as question, l.name as line, m.created_at
    from messages m join conversations c on c.id = m.conversation_id left join insurance_lines l on l.id = c.line_id
    where m.role = 'assistant' and m.status = 'sem_evidencia' and m.created_at >= ${since}
    order by m.created_at desc limit 50`);

  const [feedback] = await q<{ util: number; nao_util: number; incorreta: number }>(sql`
    select count(*) filter (where rating = 'util')::int as util,
      count(*) filter (where rating = 'nao_util')::int as nao_util,
      count(*) filter (where rating = 'incorreta')::int as incorreta
    from answer_feedback where created_at >= ${since}`);

  const wrong = await q<{ question: string; comment: string | null; created_at: Date }>(sql`
    select c.title as question, f.comment, f.created_at
    from answer_feedback f join messages m on m.id = f.message_id join conversations c on c.id = m.conversation_id
    where f.rating = 'incorreta' and f.created_at >= ${since}
    order by f.created_at desc limit 30`);

  const usage = await q<{ model: string; operation: string; calls: number; input_tokens: number; output_tokens: number; cost: string }>(sql`
    select model, operation, count(*)::int as calls, coalesce(sum(input_tokens),0)::int as input_tokens,
      coalesce(sum(output_tokens),0)::int as output_tokens, coalesce(sum(cost_usd),0)::text as cost
    from ai_usage_logs where created_at >= ${since}
    group by model, operation order by sum(cost_usd) desc nulls last`);

  const [month] = await q<{ cost: string }>(sql`select coalesce(sum(cost_usd),0)::text as cost from ai_usage_logs where created_at >= ${monthStart}`);
  const settings = await getAiSettings();
  const periodCost = usage.reduce((s, u) => s + Number(u.cost), 0);

  return {
    periodDays,
    library,
    byInsurer,
    byLine,
    consults: { ...consults, perDay },
    unanswered,
    feedback,
    wrong,
    usage,
    cost: {
      period: periodCost,
      month: Number(month.cost),
      monthlyBudget: settings.monthlyBudgetUsd,
      perAnsweredQuery: consults.answered ? periodCost / consults.answered : 0,
    },
  };
}
