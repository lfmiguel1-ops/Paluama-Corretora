import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card, PageHeader } from "@/components/ui";
import { catalogOptions } from "@/lib/server/library/catalog";
import { listSourcePages } from "@/lib/server/library/source-pages";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../../admin/usuarios/user-badges";
import { NewPageForm } from "./forms";

export const metadata: Metadata = { title: "Fontes" };

export default async function SourcePagesPage() {
  await requirePermission("documents.manage");
  const [pages, options] = await Promise.all([listSourcePages(), catalogOptions()]);
  return (
    <>
      <PageHeader
        title="Fontes"
        description="Páginas das seguradoras (ou links diretos de PDF) de onde vêm as condições gerais. Informe a seguradora e o endereço: o sistema identifica o ramo, baixa os PDFs com até 5 anos e eles passam a valer na consulta depois de lidos. Toda segunda-feira às 6h a página é relida."
      />
      <div className="grid gap-6">
        <Card title="Nova fonte">
          <NewPageForm insurers={options.insurers} lines={options.lines} />
        </Card>
        <Card title={`Fontes cadastradas (${pages.length})`}>
          {pages.length === 0 ? (
            <p className="text-sm text-muted">Nenhuma fonte cadastrada ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Seguradora / página</th>
                    <th className="py-2 pr-3 font-medium">Ramo</th>
                    <th className="py-2 pr-3 font-medium">PDFs</th>
                    <th className="py-2 pr-3 font-medium">Última leitura</th>
                    <th className="py-2 pr-3 font-medium">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {pages.map((p) => (
                    <tr key={p.id} className="border-b border-border/60 align-top last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/biblioteca/fontes/${p.id}`} className="font-medium text-brand-700 hover:underline">{p.insurer} — {p.name}</Link>
                        <div className="max-w-md truncate text-xs text-muted">{p.url}</div>
                      </td>
                      <td className="py-2 pr-3">{p.line ?? <Badge color="amber">Escolher</Badge>}</td>
                      <td className="py-2 pr-3">{p.importados}</td>
                      <td className="py-2 pr-3 text-xs">{p.last_checked_at ? formatDateTime(new Date(p.last_checked_at)) : "—"}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {!p.active ? <Badge color="gray">Pausada</Badge> : null}
                          {p.last_status === "erro" ? <Badge color="red">Erro na leitura</Badge> : null}
                          {p.na_fila || p.aguardando ? <Badge color="blue">Baixando e lendo {p.na_fila + p.aguardando}</Badge> : null}
                          {p.erros ? <Badge color="red">{p.erros} falha(s) ao baixar</Badge> : null}
                          {p.active && p.last_status === "ok" && p.line && !p.na_fila && !p.aguardando && !p.erros ? <Badge color="green">Em dia</Badge> : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
