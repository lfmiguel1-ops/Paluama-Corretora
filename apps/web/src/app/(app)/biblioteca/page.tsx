import type { Metadata } from "next";
import Link from "next/link";
import { DOCUMENT_TYPE_LABELS } from "@paluama/core/labels";
import { Alert, Badge, Card, Input, PageHeader, Select } from "@/components/ui";
import { catalogOptions } from "@/lib/server/library/catalog";
import { listDocuments } from "@/lib/server/library/documents";
import { sourcePageAlerts } from "@/lib/server/library/source-pages";
import { requirePermission } from "@/lib/server/session";
import { ApprovalBadge, ProcessingBadge, ValidityBadge } from "./badges";

export const metadata: Metadata = { title: "Documentos" };

/** De onde veio o documento: o site da seguradora (fonte) ou quem anexou. */
function Origin({ type, url, uploader }: { type: string; url: string | null; uploader: string | null }) {
  if (type === "url" && url) {
    let site = url;
    try {
      site = new URL(url).hostname.replace(/^www\./, "");
    } catch {}
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline" title={url}>
        {site}
      </a>
    );
  }
  return <span>Anexado{uploader ? ` por ${uploader}` : ""}</span>;
}

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ seguradora?: string; ramo?: string; situacao?: string; busca?: string }>;
}) {
  await requirePermission("documents.manage");
  const sp = await searchParams;
  const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
  const situation = (["pendentes", "aprovados", "erros", "removidos", "origem_alterada"] as const).find((s) => s === sp.situacao) ?? "";
  const [options, docs, alerts] = await Promise.all([
    catalogOptions(),
    listDocuments({ insurerId: uuid(sp.seguradora), lineId: uuid(sp.ramo), situation, search: sp.busca }),
    sourcePageAlerts(),
  ]);
  const linkClass = "inline-flex min-h-10 items-center rounded-md px-4 text-sm font-medium";

  return (
    <>
      <PageHeader
        title="Documentos"
        description="Tudo o que foi baixado das fontes ou anexado. Depois de lido, o documento já vale na consulta; use “Remover da consulta” quando não servir."
        actions={<Link href="/anexar" className={`${linkClass} bg-brand-700 text-white hover:bg-brand-600`}>Anexar PDF</Link>}
      />
      {alerts.semRamo ? (
        <div className="mb-4">
          <Alert tone="warning">
            {alerts.semRamo} fonte(s) sem ramo identificado: os PDFs delas só são baixados depois de escolher o ramo.{" "}
            <Link href="/biblioteca/fontes" className="font-medium underline">Ver fontes</Link>
          </Alert>
        </div>
      ) : null}
      <Card>
        <form className="mb-4 flex flex-wrap gap-3" role="search">
          <label className="sr-only" htmlFor="busca">Buscar</label>
          <Input id="busca" name="busca" placeholder="Nome ou código do documento" defaultValue={sp.busca ?? ""} className="max-w-xs" />
          <label className="sr-only" htmlFor="seguradora">Seguradora</label>
          <Select id="seguradora" name="seguradora" defaultValue={sp.seguradora ?? ""} className="max-w-52">
            <option value="">Todas as seguradoras</option>
            {options.insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </Select>
          <label className="sr-only" htmlFor="ramo">Ramo</label>
          <Select id="ramo" name="ramo" defaultValue={sp.ramo ?? ""} className="max-w-52">
            <option value="">Todos os ramos</option>
            {options.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
          <label className="sr-only" htmlFor="situacao">Situação</label>
          <Select id="situacao" name="situacao" defaultValue={situation} className="max-w-56">
            <option value="">Todas as situações</option>
            <option value="aprovados">Na consulta</option>
            <option value="pendentes">Sendo lidos</option>
            <option value="erros">Com problema na leitura</option>
            <option value="removidos">Fora da consulta</option>
            <option value="origem_alterada">Mudou na origem (URL)</option>
          </Select>
          <button type="submit" className="rounded-md border border-border px-4 text-sm hover:bg-background">Filtrar</button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr>
                <th className="py-2 pr-4 font-medium">Documento</th>
                <th className="py-2 pr-4 font-medium">Seguradora · Ramo</th>
                <th className="py-2 pr-4 font-medium">Versão mais recente</th>
                <th className="py-2 pr-4 font-medium">Origem</th>
                <th className="py-2 font-medium">Situação</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id} className="border-b border-border/60 last:border-0 align-top">
                  <td className="py-3 pr-4">
                    <Link href={`/biblioteca/documentos/${d.id}`} className="font-medium text-brand-900 hover:text-brand-700 hover:underline">{d.title}</Link>
                    <span className="block text-xs text-muted">{DOCUMENT_TYPE_LABELS[d.documentType]}{d.code ? ` · ${d.code}` : ""}</span>
                  </td>
                  <td className="py-3 pr-4">{d.insurerName}<span className="block text-xs text-muted">{d.lineName}</span></td>
                  <td className="py-3 pr-4">
                    {d.latest ? (
                      <Link href={`/biblioteca/versoes/${d.latest.id}`} className="text-brand-700 hover:underline">{d.latest.versionLabel}</Link>
                    ) : "—"}
                    <span className="block text-xs text-muted">{d.versionCount} versão(ões)</span>
                  </td>
                  <td className="py-3 pr-4 text-xs">{d.latest ? <Origin type={d.latest.sourceType} url={d.latest.sourceUrl} uploader={d.latest.uploaderName} /> : "—"}</td>
                  <td className="py-3">
                    {d.latest ? (
                      <div className="flex flex-wrap gap-1.5">
                        <ProcessingBadge status={d.latest.processingStatus} />
                        <ApprovalBadge status={d.latest.approvalStatus} />
                        <ValidityBadge status={d.latest.validityStatus} />
                        {d.sourceChanged ? <Badge color="red">Mudou na origem</Badge> : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
              {docs.length === 0 ? (
                <tr><td colSpan={5} className="py-8 text-center text-muted">Nenhum documento encontrado.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
