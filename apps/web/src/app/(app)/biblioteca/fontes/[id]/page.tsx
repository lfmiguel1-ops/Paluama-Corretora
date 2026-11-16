import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getSourcePage } from "@/lib/server/library/source-pages";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../../../admin/usuarios/user-badges";
import { IgnoreLinkButton, ImportLinkForm, PageActions, RemoveRuleButton, RuleForm } from "../forms";

export const metadata: Metadata = { title: "Página da seguradora" };

const APPROVAL: Record<string, { label: string; color: "amber" | "green" | "red" }> = {
  aguardando_revisao: { label: "Aguardando revisão", color: "amber" },
  aprovado: { label: "Aprovada", color: "green" },
  rejeitado: { label: "Rejeitada", color: "red" },
};

function fileName(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? url);
  } catch {
    return url;
  }
}

export default async function SourcePageDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aviso?: string }> }) {
  await requirePermission("documents.manage");
  const { id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getSourcePage(id);
  if (!data) notFound();
  const { page, insurerName, rules, links, documents } = data;
  const novos = links.filter((l) => l.status === "novo" || l.status === "erro");
  const importados = links.filter((l) => l.status === "importado");
  const conhecidos = links.filter((l) => l.status === "conhecido" || l.status === "ignorado");

  const LinkTitle = ({ l }: { l: (typeof links)[number] }) => (
    <div className="min-w-0">
      <div className="font-medium">{l.linkText || fileName(l.url)}</div>
      <a href={l.url} target="_blank" rel="noopener noreferrer" className="block max-w-xl truncate text-xs text-brand-700 hover:underline">{fileName(l.url)}</a>
    </div>
  );

  return (
    <>
      <PageHeader
        title={`${insurerName} — ${page.name}`}
        description={page.url}
        actions={<Link href="/biblioteca/fontes" className="text-sm text-brand-700 hover:underline">Todas as páginas</Link>}
      />
      <div className="grid gap-6">
        {aviso === "criada" ? (
          <Alert tone="success">
            Página cadastrada. Na primeira leitura, os {links.length} PDFs que já estavam na página foram guardados como referência (nada foi baixado).
            Agora crie as regras abaixo; a partir da próxima leitura, os PDFs novos que baterem com elas serão baixados.
          </Alert>
        ) : null}
        <Card
          title="Situação"
          description={`Última leitura: ${page.lastCheckedAt ? formatDateTime(page.lastCheckedAt) : "nunca"} · leitura automática toda segunda-feira às 6h`}
          actions={<div className="flex gap-1">{page.active ? <Badge color="green">Acompanhando</Badge> : <Badge color="gray">Pausada</Badge>}</div>}
        >
          {page.lastStatus === "erro" && page.lastError ? <div className="mb-3"><Alert tone="error">{page.lastError}</Alert></div> : null}
          <PageActions pageId={page.id} active={page.active} />
        </Card>

        <Card title="Regras" description="Quais PDFs novos desta página viram nova versão de qual documento. Ao baixar, a versão fica aguardando revisão e a equipe é avisada por e-mail.">
          {rules.length ? (
            <ul className="mb-4 flex flex-col gap-2">
              {rules.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm">
                  <span>
                    <strong>{r.documentTitle}</strong> ← PDFs com “{r.linkFilter}”
                  </span>
                  <RemoveRuleButton ruleId={r.id} pageId={page.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-sm text-muted">Nenhuma regra: os PDFs novos só serão listados, sem baixar.</p>
          )}
          <RuleForm pageId={page.id} documents={documents} />
        </Card>

        <Card title={`PDFs novos sem regra (${novos.length})`} description="Apareceram depois do cadastro e não bateram com nenhuma regra. Baixe como versão de um documento ou ignore.">
          {novos.length === 0 ? <p className="text-sm text-muted">Nenhum.</p> : (
            <ul className="flex flex-col gap-3">
              {novos.map((l) => (
                <li key={l.id} className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <LinkTitle l={l} />
                    <span className="text-xs text-muted">visto em {formatDateTime(l.firstSeenAt)}</span>
                  </div>
                  {l.status === "erro" && l.error ? <p className="text-xs text-red-700">{l.error}</p> : null}
                  <div className="flex flex-wrap items-end gap-2">
                    <ImportLinkForm linkId={l.id} pageId={page.id} documents={documents} />
                    {l.status === "novo" ? <IgnoreLinkButton linkId={l.id} pageId={page.id} /> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Baixados para a biblioteca (${importados.length})`}>
          {importados.length === 0 ? <p className="text-sm text-muted">Nenhum ainda.</p> : (
            <ul className="flex flex-col gap-2">
              {importados.map((l) => (
                <li key={l.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border p-3 text-sm">
                  <LinkTitle l={l} />
                  <div className="flex flex-wrap items-center gap-2">
                    {l.documentTitle ? <span className="text-xs text-muted">{l.documentTitle}</span> : null}
                    {l.approvalStatus ? <Badge color={APPROVAL[l.approvalStatus]?.color ?? "gray"}>{APPROVAL[l.approvalStatus]?.label ?? l.approvalStatus}</Badge> : null}
                    {l.versionId ? <Link href={`/biblioteca/versoes/${l.versionId}`} className="text-xs text-brand-700 hover:underline">Revisar</Link> : null}
                  </div>
                  {l.error ? <p className="w-full text-xs text-amber-800">Última conferência: {l.error}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Já estavam na página no cadastro (${conhecidos.length})`} description="Inclui versões anteriores. Para a pesquisa pela data da contratação (sinistro), baixe as versões antigas que interessam e informe as datas de vigência ao aprovar.">
          <details>
            <summary className="cursor-pointer text-sm text-brand-700">Mostrar a lista</summary>
            <ul className="mt-3 flex flex-col gap-2">
              {conhecidos.map((l) => (
                <li key={l.id} className="flex flex-wrap items-end justify-between gap-2 border-b border-border/60 pb-2 text-sm last:border-0">
                  <LinkTitle l={l} />
                  <div className="flex items-center gap-2">
                    {l.status === "ignorado" ? <Badge color="gray">Ignorado</Badge> : null}
                    <ImportLinkForm linkId={l.id} pageId={page.id} documents={documents} label="Baixar" />
                  </div>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      </div>
    </>
  );
}
