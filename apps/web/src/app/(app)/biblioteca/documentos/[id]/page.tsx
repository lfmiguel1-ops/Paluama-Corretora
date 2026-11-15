import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOCUMENT_TYPE_LABELS } from "@paluama/core/labels";
import { Card, PageHeader } from "@/components/ui";
import { getDocumentDetail } from "@/lib/server/library/documents";
import { listSources } from "@/lib/server/library/url-import";
import { SourcesPanel } from "./sources-panel";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../../../admin/usuarios/user-badges";
import { ApprovalBadge, formatDate, formatSize, ProcessingBadge, QualityBadge, ValidityBadge } from "../../badges";

export const metadata: Metadata = { title: "Documento" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("documents.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const doc = await getDocumentDetail(id);
  if (!doc) notFound();
  const sources = await listSources(doc.id);

  return (
    <>
      <PageHeader
        title={doc.title}
        description={`${DOCUMENT_TYPE_LABELS[doc.documentType]} · ${doc.insurerName} · ${doc.lineName}${doc.modalityName ? ` · ${doc.modalityName}` : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/biblioteca" className="text-sm text-brand-700 hover:underline">Voltar à biblioteca</Link>
            <Link href={`/biblioteca/enviar?documento=${doc.id}`} className="inline-flex min-h-10 items-center rounded-md bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-600">
              Enviar nova versão
            </Link>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card title="Dados">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Código</dt><dd>{doc.code ?? "—"}</dd>
            <dt className="text-muted">Produtos</dt><dd>{doc.products.length ? doc.products.map((p) => p.name).join(", ") : "—"}</dd>
            <dt className="text-muted">Cadastrado em</dt><dd>{formatDateTime(doc.createdAt)}</dd>
            <dt className="text-muted">Observações</dt><dd>{doc.notes ?? "—"}</dd>
          </dl>
        </Card>
        <Card title={`Versões (${doc.versions.length})`} description="Versões nunca são apagadas nem substituídas automaticamente.">
          <ul className="divide-y divide-border">
            {doc.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div>
                  <Link href={`/biblioteca/versoes/${v.id}`} className="font-medium text-brand-900 hover:text-brand-700 hover:underline">
                    Versão {v.versionLabel}
                  </Link>
                  <p className="text-xs text-muted">
                    {v.originalFilename} · {formatSize(v.fileSize)}{v.pageCount ? ` · ${v.pageCount} páginas` : ""}
                  </p>
                  <p className="text-xs text-muted">
                    Enviada em {formatDateTime(v.createdAt)}{v.uploadedByName ? ` por ${v.uploadedByName}` : ""} · Vigência: {formatDate(v.validFrom)} a {formatDate(v.validUntil)}
                  </p>
                  {v.processingError ? <p className="mt-1 text-xs text-red-700">{v.processingError}</p> : null}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <ProcessingBadge status={v.processingStatus} />
                  {v.processingStatus === "processado" ? <QualityBadge status={v.qualityStatus} /> : null}
                  <ApprovalBadge status={v.approvalStatus} />
                  <ValidityBadge status={v.validityStatus} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {sources.length ? (
        <div className="mt-6">
          <Card title="Origens monitoradas" description="Endereços públicos verificados toda semana. Mudanças só geram aviso; nenhuma versão é substituída automaticamente.">
            <SourcesPanel
              documentId={doc.id}
              sources={sources.map((x) => ({
                id: x.id,
                url: x.url,
                active: x.active,
                lastCheckedAt: x.lastCheckedAt?.toISOString() ?? null,
                lastStatus: x.lastStatus,
                lastError: x.lastError,
                changeDetectedAt: x.changeDetectedAt?.toISOString() ?? null,
              }))}
            />
          </Card>
        </div>
      ) : null}
    </>
  );
}
