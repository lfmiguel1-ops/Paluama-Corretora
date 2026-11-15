import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AnswerActions } from "@/components/answer/answer-actions";
import { Answer, SourceList } from "@/components/answer/answer-view";
import { Alert, BrandMark, Card } from "@/components/ui";
import { activeShareFor, getOwnAnswer } from "@/lib/server/answers";
import { requirePermission } from "@/lib/server/session";
import { AI_DISCLAIMER } from "@/lib/shared/answer-format";
import { formatDateTime } from "../../admin/usuarios/user-badges";

export const metadata: Metadata = { title: "Consulta" };

export default async function HistoryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermission("search.use");
  const { id } = await params;
  const answer = await getOwnAnswer(id, user);
  if (!answer) notFound();
  const shareId = await activeShareFor(answer.messageId, user.id);
  return (
    <div className="flex flex-col gap-4">
      <div className="hidden print:block"><BrandMark /></div>
      <Link href="/historico" className="text-sm text-brand-700 hover:underline print:hidden">← Minhas consultas</Link>
      <Card>
        <p className="text-xs text-muted">{formatDateTime(answer.createdAt)}{answer.lineName ? ` · ${answer.lineName}` : ""}</p>
        <h1 className="mt-1 text-lg font-semibold text-brand-900">{answer.question}</h1>
        <div className="mt-4 flex flex-col gap-4">
          {answer.insurersWithoutDocuments.length ? <Alert tone="warning">Sem documentos aprovados para análise: {answer.insurersWithoutDocuments.join(", ")}.</Alert> : null}
          <Answer text={answer.text} />
          {answer.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
          {answer.sources.length ? <SourceList sources={answer.sources} /> : null}
          <p className="text-xs text-muted">{AI_DISCLAIMER}</p>
          {answer.shareable ? (
            <AnswerActions messageId={answer.messageId} question={answer.question} text={answer.text} sources={answer.sources} initialShareId={shareId} showPrintLink={false} />
          ) : null}
        </div>
      </Card>
    </div>
  );
}
