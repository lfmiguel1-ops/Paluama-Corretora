import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/answer/print-button";
import { Answer, SourceList } from "@/components/answer/answer-view";
import { Alert, BrandMark, Card } from "@/components/ui";
import { getSharedAnswer } from "@/lib/server/answers";
import { requirePermission } from "@/lib/server/session";
import { AI_DISCLAIMER } from "@/lib/shared/answer-format";
import { formatDateTime } from "../../admin/usuarios/user-badges";

export const metadata: Metadata = { title: "Resposta compartilhada" };

/** Resposta aberta por link interno: exige login; o link pode ser desativado por quem o criou. */
export default async function SharedAnswerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePermission("search.use");
  const { id } = await params;
  const answer = await getSharedAnswer(id, user);
  if (!answer) notFound();
  return (
    <div className="flex flex-col gap-4">
      <div className="hidden print:block"><BrandMark /></div>
      <Alert tone="info">Compartilhada por {answer.sharedBy} em {formatDateTime(answer.sharedAt)}. Consulta feita em {formatDateTime(answer.createdAt)}.</Alert>
      <Card>
        {answer.lineName ? <p className="text-xs text-muted">{answer.lineName}</p> : null}
        <h1 className="mt-1 text-lg font-semibold text-brand-900">{answer.question}</h1>
        <div className="mt-4 flex flex-col gap-4">
          <Answer text={answer.text} />
          {answer.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
          {answer.sources.length ? <SourceList sources={answer.sources} /> : null}
          <p className="text-xs text-muted">{AI_DISCLAIMER}</p>
          <div className="print:hidden"><PrintButton /></div>
        </div>
      </Card>
    </div>
  );
}
