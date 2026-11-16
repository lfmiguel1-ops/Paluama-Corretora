import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { catalogOptions } from "@/lib/server/library/catalog";
import { listSourcePages } from "@/lib/server/library/source-pages";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../../admin/usuarios/user-badges";
import { NewPageForm } from "./forms";

export const metadata: Metadata = { title: "Páginas das seguradoras" };

export default async function SourcePagesPage() {
  await requirePermission("documents.manage");
  const [pages, options] = await Promise.all([listSourcePages(), catalogOptions()]);
  return (
    <>
      <PageHeader
        title="Páginas das seguradoras"
        description="O sistema lê estas páginas toda segunda-feira às 6h. PDFs novos que batem com uma regra são baixados e ficam aguardando revisão; nada é aprovado sozinho."
      />
      <div className="grid gap-6">
        <Card title="Páginas acompanhadas">
          {pages.length === 0 ? (
            <p className="text-sm text-muted">Nenhuma página cadastrada ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Seguradora / página</th>
                    <th className="py-2 pr-3 font-medium">Última leitura</th>
                    <th className="py-2 pr-3 font-medium">Regras</th>
                    <th className="py-2 pr-3 font-medium">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {pages.map((p) => (
                    <tr key={p.id} className="border-b border-border/60 last:border-0 align-top">
                      <td className="py-2 pr-3">
                        <Link href={`/biblioteca/fontes/${p.id}`} className="font-medium text-brand-700 hover:underline">{p.insurer} — {p.name}</Link>
                        <div className="max-w-md truncate text-xs text-muted">{p.url}</div>
                      </td>
                      <td className="py-2 pr-3 text-xs">{p.last_checked_at ? formatDateTime(new Date(p.last_checked_at)) : "—"}</td>
                      <td className="py-2 pr-3">{p.rules}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {!p.active ? <Badge color="gray">Pausada</Badge> : null}
                          {p.last_status === "erro" ? <Badge color="red">Erro na leitura</Badge> : null}
                          {p.aguardando ? <Badge color="amber">{p.aguardando} aguardando revisão</Badge> : null}
                          {p.novos ? <Badge color="blue">{p.novos} PDF(s) novo(s) sem regra</Badge> : null}
                          {p.rules === 0 ? <Badge color="gray">Sem regras</Badge> : null}
                          {p.active && p.last_status === "ok" && !p.aguardando && !p.novos && p.rules > 0 ? <Badge color="green">Em dia</Badge> : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Cadastrar página" description="Use a página do site da seguradora que lista as condições gerais (inclusive as anteriores).">
          {options.insurers.length ? <NewPageForm insurers={options.insurers} /> : <Alert tone="info">Cadastre a seguradora no Catálogo primeiro.</Alert>}
        </Card>
      </div>
    </>
  );
}
