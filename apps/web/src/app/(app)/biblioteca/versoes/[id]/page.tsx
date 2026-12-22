import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PAGE_FLAG_LABELS } from "@paluama/core/labels";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getVersionForReview } from "@/lib/server/library/documents";
import { requirePermission } from "@/lib/server/session";
import { can } from "@/lib/shared/permissions";
import { suggestValidityStart } from "@/lib/shared/validity-date";
import { formatDateTime } from "../../../admin/usuarios/user-badges";
import { ApprovalBadge, formatDate, ProcessingBadge, QualityBadge, ValidityBadge } from "../../badges";
import { AutoRefresh } from "./auto-refresh";
import { ApproveForm, RejectForm, ReprocessForm, ValidityForm } from "./decision-forms";

export const metadata: Metadata = { title: "Revisão de documento" };

const DECISION_LABELS: Record<string, string> = {
  aprovado: "Aprovou",
  rejeitado: "Rejeitou",
  reprocessar: "Pediu reprocessamento",
  historico: "Marcou como histórico",
  vigencia: "Alterou a vigência",
};

export default async function ReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pagina?: string; aviso?: string }>;
}) {
  const user = await requirePermission("documents.manage");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getVersionForReview(id);
  if (!data) notFound();
  const { version, document: doc, pages, chunkCount, approvals } = data;
  const summary = version.qualitySummary;
  const canApprove = can(user.role, "documents.approve");
  const processing = version.processingStatus === "recebido" || version.processingStatus === "em_processamento";
  // Lido, aguardando a inclusão automática (índice de significado + conferência da seguradora): segundos.
  const entering = version.processingStatus === "processado" && version.approvalStatus === "aguardando_revisao" && version.qualityStatus !== "falha_critica";
  const pageNumber = Math.min(Math.max(1, Number(sp.pagina) || 1), Math.max(1, pages.length));
  const page = pages.find((p) => p.pageNumber === pageNumber);
  const otherValid = doc.versions.filter((v) => v.id !== version.id && v.validityStatus === "vigente").length;
  const suggestion = version.validFrom ? null : suggestValidityStart(pages);
  const pageHref = (n: number) => `/biblioteca/versoes/${id}?pagina=${n}`;

  return (
    <>
      {processing || entering ? <AutoRefresh /> : null}
      <PageHeader
        title={`${doc.title} — versão ${version.versionLabel}`}
        description={`${doc.insurerName} · ${doc.lineName} · ${version.originalFilename}${version.pageCount ? ` · ${version.pageCount} páginas` : ""}`}
        actions={<Link href={`/biblioteca/documentos/${doc.id}`} className="text-sm text-brand-700 hover:underline">Ver todas as versões</Link>}
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <ProcessingBadge status={version.processingStatus} />
        {version.processingStatus === "processado" ? <QualityBadge status={version.qualityStatus} /> : null}
        <ApprovalBadge status={version.approvalStatus} />
        <ValidityBadge status={version.validityStatus} />
      </div>

      <div className="mb-6 flex flex-col gap-3">
        {sp.aviso === "enviado" ? <Alert tone="success">Arquivo recebido. O processamento roda em segundo plano; esta tela se atualiza sozinha.</Alert> : null}
        {processing ? <Alert tone="info">Processando o documento (validação, extração de texto e OCR quando necessário)… Documentos digitalizados podem levar alguns minutos.</Alert> : null}
        {version.processingStatus === "erro" ? <Alert tone="error">{version.processingError ?? "Erro no processamento."}</Alert> : null}
      </div>

      {version.processingStatus === "processado" && summary ? (
        <div className="mb-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card title="Relatório de qualidade">
            <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div><dt className="text-muted">Páginas</dt><dd className="text-lg font-semibold">{summary.pageCount}</dd></div>
              <div><dt className="text-muted">Com OCR</dt><dd className="text-lg font-semibold">{summary.ocrPages}</dd></div>
              <div><dt className="text-muted">Confiança média do OCR</dt><dd className="text-lg font-semibold">{summary.averageOcrConfidence !== null ? `${Math.round(summary.averageOcrConfidence)}%` : "—"}</dd></div>
              <div><dt className="text-muted">Trechos / seções</dt><dd className="text-lg font-semibold">{chunkCount} / {summary.sectionCount}</dd></div>
            </dl>
            {summary.messages.length ? (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {summary.messages.map((m) => <li key={m}>{m}</li>)}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nenhum problema encontrado na extração.</p>
            )}
            {[...new Set([...summary.criticalPages, ...summary.lowConfidencePages, ...summary.pagesWithLowConfidenceValues, ...summary.pagesWithTables])].length ? (
              <p className="mt-3 text-sm">
                Páginas para conferir:{" "}
                {[...new Set([...summary.criticalPages, ...summary.lowConfidencePages, ...summary.pagesWithLowConfidenceValues, ...summary.pagesWithTables])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <Link key={n} href={pageHref(n)} className="mr-2 text-brand-700 hover:underline">{n}</Link>
                  ))}
              </p>
            ) : null}
          </Card>
          <Card title="Consulta">
            {version.approvalStatus === "rejeitado" ? (
              <div className="mb-3"><Alert tone="warning">Fora da consulta. Para usar de novo nas respostas, confira as datas e clique em “Voltar para a consulta”.</Alert></div>
            ) : null}
            {entering ? <Alert tone="info">Lido. Conferindo o nome da seguradora e incluindo na consulta…</Alert> : null}
            {version.approvalStatus === "rejeitado" && canApprove && version.qualityStatus !== "falha_critica" ? (
              <ApproveForm
                label="Voltar para a consulta"
                versionId={version.id}
                defaults={{ publishedAt: version.publishedAt, validFrom: version.validFrom ?? suggestion?.date ?? null, validUntil: version.validUntil }}
                validFromHint={suggestion ? `Sugerida pelo documento (p. ${suggestion.page}): “${suggestion.snippet}”. Confira.` : "Necessária para a pesquisa pela data da contratação."}
                otherValidCount={otherValid}
              />
            ) : null}
            {version.qualityStatus === "falha_critica" ? (
              <Alert tone="error">A leitura deste PDF falhou: ele não entra na consulta. Leia de novo ou envie um arquivo de melhor qualidade.</Alert>
            ) : null}
            {version.approvalStatus === "aprovado" ? (
              <div className="flex flex-col gap-3">
                <Alert tone="success">Na consulta{version.approvedAt ? ` desde ${formatDateTime(version.approvedAt)}` : ""}. Vigência: {formatDate(version.validFrom)} a {formatDate(version.validUntil)}.</Alert>
                {canApprove ? (
                  <details>
                    <summary className="cursor-pointer text-sm text-brand-700">Ajustar vigência</summary>
                    <div className="mt-3"><ValidityForm versionId={version.id} current={{ validityStatus: version.validityStatus, validFrom: version.validFrom, validUntil: version.validUntil }} /></div>
                  </details>
                ) : null}
              </div>
            ) : null}

          </Card>
        </div>
      ) : null}

      {pages.length ? (
        <Card title="Conferência lado a lado" description="À esquerda, o PDF original; à direita, o texto extraído da mesma página física.">
          <nav aria-label="Páginas" className="mb-4 flex flex-wrap gap-1.5">
            {pages.map((p) => (
              <Link
                key={p.pageNumber}
                href={pageHref(p.pageNumber)}
                aria-current={p.pageNumber === pageNumber ? "page" : undefined}
                title={p.flags.map((f) => PAGE_FLAG_LABELS[f]).join("; ") || "Sem alertas"}
                className={`min-w-9 rounded border px-2 py-1 text-center text-xs ${
                  p.pageNumber === pageNumber
                    ? "border-brand-700 bg-brand-700 text-white"
                    : p.flags.some((f) => f === "ocr_critico" || f === "pagina_vazia")
                      ? "border-red-300 bg-red-50 text-red-800"
                      : p.flags.length
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-border bg-surface"
                }`}
              >
                {p.pageNumber}
              </Link>
            ))}
          </nav>
          <p className="mb-3 text-xs text-muted">
            O PDF não apareceu?{" "}
            <a href={`/api/documentos/versoes/${version.id}/arquivo#page=${pageNumber}`} target="_blank" rel="noopener" className="text-brand-700 hover:underline">
              Abrir o PDF em nova aba na página {pageNumber}
            </a>
          </p>
          <div className="grid gap-4 xl:grid-cols-2">
            <iframe
              key={pageNumber}
              src={`/api/documentos/versoes/${version.id}/arquivo#page=${pageNumber}`}
              title={`PDF original, página ${pageNumber}`}
              className="h-[75vh] w-full rounded-md border border-border bg-white"
            />
            <div className="flex min-w-0 flex-col gap-3">
              {page ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <strong>Página física {page.pageNumber}</strong>
                    <span className="text-muted">
                      {page.printedPageLabel && page.printedPageLabel !== String(page.pageNumber) ? `(impressa: ${page.printedPageLabel})` : ""}
                    </span>
                    <Badge color={page.extractionMethod === "ocr" ? "amber" : page.extractionMethod === "vazia" ? "red" : "green"}>
                      {page.extractionMethod === "ocr" ? `OCR · confiança ${Math.round(page.ocrConfidence ?? 0)}%` : page.extractionMethod === "vazia" ? "Sem texto" : "Texto digital"}
                    </Badge>
                  </div>
                  {page.flags.length ? (
                    <ul className="flex flex-col gap-1">
                      {page.flags.map((f) => (
                        <li key={f}><Alert tone={f === "ocr_critico" || f === "pagina_vazia" ? "error" : "warning"}>{PAGE_FLAG_LABELS[f]}</Alert></li>
                      ))}
                    </ul>
                  ) : null}
                  <pre className="h-[65vh] overflow-auto whitespace-pre rounded-md border border-border bg-background p-4 font-mono text-xs leading-relaxed">
                    {page.text || "(nenhum texto extraído desta página)"}
                  </pre>
                </>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {canApprove && version.processingStatus === "processado" && version.approvalStatus !== "rejeitado" ? (
          <Card title="Remover da consulta" description="Use quando o arquivo não for condição geral, estiver errado ou ilegível. Ele continua guardado.">
            <RejectForm versionId={version.id} />
          </Card>
        ) : null}
        {!processing ? (
          <Card title="Ler de novo" description="Executa de novo a validação e a extração (ex.: após ajuste no sistema). Volta para a consulta sozinho se a leitura der certo.">
            <ReprocessForm versionId={version.id} />
          </Card>
        ) : null}
        <Card title="Histórico de decisões">
          {approvals.length ? (
            <ul className="divide-y divide-border text-sm">
              {approvals.map((a, i) => (
                <li key={i} className="py-2">
                  <span className="font-medium">{a.decidedByName ?? "Sistema"}</span> — {DECISION_LABELS[a.decision] ?? a.decision}
                  <span className="block text-xs text-muted">{formatDateTime(a.decidedAt)}{a.comment ? ` · ${a.comment}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nenhuma decisão registrada.</p>
          )}
        </Card>
      </div>
    </>
  );
}
