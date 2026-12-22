import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getSourcePage } from "@/lib/server/library/source-pages";
import { requirePermission } from "@/lib/server/session";
import { formatDateTime } from "../../../admin/usuarios/user-badges";
import { LineForm, PageActions, RetryButton } from "../forms";
import { fileName, fmtDate } from "../format";

export const metadata: Metadata = { title: "Fonte" };

type Link_ = NonNullable<Awaited<ReturnType<typeof getSourcePage>>>["links"][number];

/** Situação de cada PDF, em linguagem simples. */
function status(l: Link_): { label: string; color: "green" | "gray" | "blue" | "amber" | "red" } {
  if (l.status === "erro") return { label: "Falhou ao baixar", color: "red" };
  if (l.status === "disponivel") return { label: "Aguardando o ramo", color: "amber" };
  if (l.status === "na_fila") return { label: "Na fila para baixar", color: "blue" };
  if (l.processingStatus === "erro" || l.qualityStatus === "falha_critica") return { label: "Com problema na leitura", color: "red" };
  if (l.processingStatus !== "processado") return { label: "Lendo o PDF…", color: "blue" };
  if (l.approvalStatus === "rejeitado") return { label: "Fora da consulta", color: "gray" };
  if (l.approvalStatus !== "aprovado") return { label: "Lendo o PDF…", color: "blue" };
  if (l.validityStatus === "vigente") return { label: "Vigente", color: "green" };
  if (l.validityStatus === "historico") return { label: "Anterior", color: "gray" };
  return { label: "Na consulta (sem data)", color: "green" };
}

export default async function SourcePageDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aviso?: string }> }) {
  await requirePermission("documents.manage");
  const { id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getSourcePage(id);
  if (!data) notFound();
  const { page, insurerName, lines, links } = data;
  const lineName = lines.find((l) => l.id === page.lineId)?.name ?? null;
  const current = links.filter((l) => !["antigo", "ignorado"].includes(l.status));
  const old = links.filter((l) => l.status === "antigo");
  const valid = current.filter((l) => l.approvalStatus === "aprovado").length;
  const working = current.filter((l) => ["Na fila para baixar", "Lendo o PDF…"].includes(status(l).label)).length;
  const problems = current.filter((l) => status(l).color === "red").length;

  return (
    <>
      <PageHeader
        title={`${insurerName} — ${page.name}`}
        description={page.url}
        actions={<Link href="/biblioteca/fontes" className="text-sm text-brand-700 hover:underline">Todas as fontes</Link>}
      />
      <div className="grid gap-6">
        {aviso === "criada" && lineName ? (
          <Alert tone="success">
            Página lida: {links.length} PDF(s) encontrados. Ramo identificado: {lineName}. Os PDFs com até 5 anos estão sendo baixados e passam a valer na
            consulta depois de lidos.
          </Alert>
        ) : null}

        <Card
          title="Ramo"
          description={lineName ? "Vale para os PDFs cujo nome não indica outro ramo (ex.: Veraneio numa página de Residencial)." : undefined}
        >
          {lineName ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-900">
                Ramo: <strong>{lineName}</strong>
              </span>
              <details className="text-sm">
                <summary className="cursor-pointer text-brand-700">trocar</summary>
                <div className="mt-2"><LineForm pageId={page.id} lines={lines} current={page.lineId} /></div>
              </details>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Alert tone="warning">Não consegui identificar o ramo desta página. Escolha o ramo para os PDFs serem baixados.</Alert>
              <LineForm pageId={page.id} lines={lines} current={null} />
              <p className="text-sm text-muted">
                O ramo não está na lista? <Link href="/biblioteca/catalogo?aba=ramos" className="text-brand-700 underline">Cadastre um ramo novo</Link> e volte aqui.
              </p>
            </div>
          )}
        </Card>

        <Card
          title="Situação"
          description={`Última leitura: ${page.lastCheckedAt ? formatDateTime(page.lastCheckedAt) : "nunca"} · leitura automática toda segunda-feira às 6h`}
          actions={page.active ? <Badge color="green">Acompanhando</Badge> : <Badge color="gray">Pausada</Badge>}
        >
          {page.lastStatus === "erro" && page.lastError ? <div className="mb-3"><Alert tone="error">{page.lastError}</Alert></div> : null}
          <dl className="mb-4 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-md border border-border p-3"><dt className="text-xs text-muted">Na consulta</dt><dd className="text-2xl font-semibold">{valid}</dd></div>
            <div className="rounded-md border border-border p-3"><dt className="text-xs text-muted">Baixando / lendo</dt><dd className="text-2xl font-semibold">{working}</dd></div>
            <div className="rounded-md border border-border p-3"><dt className="text-xs text-muted">Com problema</dt><dd className="text-2xl font-semibold">{problems}</dd></div>
          </dl>
          <PageActions pageId={page.id} active={page.active} />
        </Card>

        <Card title={`PDFs (${current.length})`} description="O mais recente de cada produto fica vigente; os anteriores ficam como histórico (consultados pela data da contratação).">
          {current.length === 0 ? <p className="text-sm text-muted">Nenhum PDF com até 5 anos.</p> : (
            <ul className="flex flex-col gap-2">
              {current.map((l) => {
                const st = status(l);
                return (
                  <li key={l.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border p-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium">{[l.lineName, l.productName].filter(Boolean).join(" › ") || fileName(l.url)}{l.linkDate ? ` · ${fmtDate(l.linkDate)}` : ""}</div>
                      <a href={l.url} target="_blank" rel="noopener noreferrer" className="block max-w-xl truncate text-xs text-brand-700 hover:underline">{fileName(l.url)}</a>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={st.color}>{st.label}</Badge>
                      {l.status === "erro" && (l.lineId ?? page.lineId) ? <RetryButton pageId={page.id} linkId={l.id} lineId={(l.lineId ?? page.lineId)!} /> : null}
                      {l.versionId ? <Link href={`/biblioteca/versoes/${l.versionId}`} className="text-xs text-brand-700 hover:underline">Abrir</Link> : null}
                    </div>
                    {l.error ? <p className="w-full text-xs text-amber-800">{l.status === "erro" ? "" : "Última conferência: "}{l.error}</p> : null}
                  </li>
                );
              })}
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
