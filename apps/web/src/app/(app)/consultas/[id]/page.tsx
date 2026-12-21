import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Answer, SourceList } from "@/components/answer/answer-view";
import { Alert, Card } from "@/components/ui";
import { requirePermission } from "@/lib/server/session";
import { getTeamAnswer } from "@/lib/server/team-answers";
import { AI_DISCLAIMER } from "@/lib/shared/answer-format";
import { formatDateTime } from "../../admin/usuarios/user-badges";

export const metadata: Metadata = { title: "Consulta da equipe" };

export default async function TeamAnswerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermission("search.use");
  const { id } = await params;
  const answer = await getTeamAnswer(id, { id: user.id, role: user.role });
  if (!answer) notFound();
  return (
    <div className="flex flex-col gap-4">
      <Link href="/consultas" className="text-sm text-brand-700 hover:underline">← Consultas da equipe</Link>
      <Card>
        <p className="text-xs text-muted">
          {formatDateTime(answer.createdAt)}
          {answer.lineName ? ` · ${answer.lineName}` : ""} · {answer.mode}
          {answer.insurers.length ? ` · ${answer.insurers.join(", ")}` : ""}
          {answer.filters.referenceDate ? ` · contratação em ${answer.filters.referenceDate.split("-").reverse().join("/")}` : ""}
        </p>
        <h1 className="mt-1 text-lg font-semibold text-brand-900">{answer.question}</h1>
        <div className="mt-4 flex flex-col gap-4">
          {answer.upToDate ? (
            <Alert tone="success">Os documentos aprovados deste escopo não mudaram desde esta resposta.</Alert>
          ) : (
            <Alert tone="warning">A biblioteca mudou desde esta resposta (novas versões aprovadas ou vigência alterada). Pergunte de novo à IA antes de usar.</Alert>
          )}
          {answer.insurersWithoutDocuments.length ? <Alert tone="warning">Sem documentos aprovados para análise: {answer.insurersWithoutDocuments.join(", ")}.</Alert> : null}
          <Answer text={answer.text} />
          {answer.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
          {answer.sources.length ? <SourceList sources={answer.sources} /> : null}
          <p className="text-xs text-muted">{AI_DISCLAIMER}</p>
          <div>
            <Link href={`/?refazer=${answer.messageId}`} className="inline-flex min-h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:bg-brand-50">
              Fazer esta pergunta na consulta
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}
