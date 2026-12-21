import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getSourcePage } from "@/lib/server/library/source-pages";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../../../admin/usuarios/user-badges";
import { AvailabilityForm, PageActions } from "../forms";
import { fileName, fmtDate } from "../format";

export const metadata: Metadata = { title: "Página da seguradora" };

const APPROVAL: Record<string, { label: string; color: "amber" | "green" | "red" }> = {
  aguardando_revisao: { label: "Aguardando revisão", color: "amber" },
  aprovado: { label: "Aprovada", color: "green" },
  rejeitado: { label: "Rejeitada", color: "red" },
};

export default async function SourcePageDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aviso?: string }> }) {
  await requirePermission("documents.manage");
  const { id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getSourcePage(id);
  if (!data) notFound();
  const { page, insurerName, lines, links } = data;
  const pending = links.filter((l) => l.status === "disponivel" || l.status === "erro");
  const ignored = links.filter((l) => l.status === "ignorado");
  const inLibrary = links.filter((l) => l.status === "importado" || l.status === "na_fila");
  const old = links.filter((l) => l.status === "antigo");
  const unclassified = pending.filter((l) => !l.lineId).length;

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
            Página lida: {links.length} PDF(s) encontrados e classificados por ramo, produto e data. Nada foi baixado. Confira a lista abaixo e aprove o que deve
            entrar na biblioteca.
          </Alert>
        ) : null}
        <Card
          title="Situação"
          description={`Última leitura: ${page.lastCheckedAt ? formatDateTime(page.lastCheckedAt) : "nunca"} · leitura automática toda segunda-feira às 6h (PDFs novos entram na lista e a equipe recebe um e-mail)`}
          actions={<div className="flex gap-1">{page.active ? <Badge color="green">Acompanhando</Badge> : <Badge color="gray">Pausada</Badge>}</div>}
        >
          {page.lastStatus === "erro" && page.lastError ? <div className="mb-3"><Alert tone="error">{page.lastError}</Alert></div> : null}
          <PageActions pageId={page.id} active={page.active} />
        </Card>

        <Card
          title={`Disponíveis para baixar (${pending.length})`}
          description="Vêm marcadas só as versões atuais de cada produto. Confira o ramo e o produto de cada linha; versões anteriores (até 5 anos) podem ser marcadas à mão. Depois de baixados e lidos, os PDFs sem ressalvas são aprovados em seu nome; os demais ficam aguardando revisão."
        >
          {lines.length === 0 ? (
            <div className="mb-3">
              <Alert tone="warning">
                Nenhum ramo cadastrado ainda, por isso a coluna Ramo está vazia. Cadastre os ramos em{" "}
                <Link href="/biblioteca/catalogo?aba=ramos" className="underline">Catálogo › Ramos e modalidades</Link>: os PDFs desta lista recebem o ramo automaticamente.
              </Alert>
            </div>
          ) : unclassified ? (
            <div className="mb-3">
              <Alert tone="warning">
                {unclassified} PDF(s) sem ramo identificado: escolha o ramo na linha. Se o ramo não existir, cadastre-o (com as palavras que o identificam) em{" "}
                <Link href="/biblioteca/catalogo" className="underline">Catálogo</Link>.
              </Alert>
            </div>
          ) : null}
          <AvailabilityForm pageId={page.id} rows={pending} ignored={ignored} lines={lines} />
        </Card>

        <Card title={`Na biblioteca (${inLibrary.length})`}>
          {inLibrary.length === 0 ? <p className="text-sm text-muted">Nenhum ainda.</p> : (
            <ul className="flex flex-col gap-2">
              {inLibrary.map((l) => (
                <li key={l.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border p-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{[l.lineName, l.productName].filter(Boolean).join(" › ")}{l.linkDate ? ` · ${fmtDate(l.linkDate)}` : ""}</div>
                    <a href={l.url} target="_blank" rel="noopener noreferrer" className="block max-w-xl truncate text-xs text-brand-700 hover:underline">{fileName(l.url)}</a>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {l.status === "na_fila" ? <Badge color="blue">Na fila de download</Badge> : null}
                    {l.status === "importado" && l.processingStatus !== "processado" && l.processingStatus !== "erro" ? <Badge color="blue">Lendo o PDF…</Badge> : null}
                    {l.approvalStatus ? <Badge color={APPROVAL[l.approvalStatus]?.color ?? "gray"}>{APPROVAL[l.approvalStatus]?.label ?? l.approvalStatus}</Badge> : null}
                    {l.versionId ? <Link href={`/biblioteca/versoes/${l.versionId}`} className="text-xs text-brand-700 hover:underline">Abrir</Link> : null}
                  </div>
                  {l.error ? <p className="w-full text-xs text-amber-800">Última conferência: {l.error}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`Com mais de 5 anos (${old.length})`} description="Só listados. Pela regra da corretora, PDFs com mais de 5 anos não são baixados.">
          {old.length === 0 ? <p className="text-sm text-muted">Nenhum.</p> : (
            <details>
              <summary className="cursor-pointer text-sm text-brand-700">Mostrar a lista</summary>
              <ul className="mt-3 flex flex-col gap-1 text-sm">
                {old.map((l) => (
                  <li key={l.id} className="flex flex-wrap justify-between gap-2 border-b border-border/60 pb-1 last:border-0">
                    <a href={l.url} target="_blank" rel="noopener noreferrer" className="break-all text-brand-700 hover:underline">{fileName(l.url)}</a>
                    <span className="text-xs text-muted">{[l.lineName, l.productName, fmtDate(l.linkDate)].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      </div>
    </>
  );
}
