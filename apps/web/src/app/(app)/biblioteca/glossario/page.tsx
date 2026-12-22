import type { Metadata } from "next";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { listGlossary } from "@/lib/server/library/glossary";
import { requirePermission } from "@/lib/server/session";
import { GlossaryForm } from "./form";
import { ConfigTabs } from "@/app/(app)/config-tabs";


export const metadata: Metadata = { title: "Glossário" };

export default async function GlossaryPage() {
  await requirePermission("documents.manage");
  const terms = await listGlossary();
  return (
    <>
      <ConfigTabs current="glossario" />
      <PageHeader
        title="Glossário de termos"
        description="Liga palavras do dia a dia aos termos usados nas condições gerais, para a busca encontrar os trechos certos."
      />
      <div className="mb-6">
        <Alert tone="info">
          Termos relacionados <strong>ampliam a busca</strong>, mas não são tratados como equivalentes: a resposta sempre
          respeita o que cada documento diz (ex.: alagamento e inundação podem ter coberturas diferentes).
        </Alert>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title={`Termos (${terms.length})`}>
          {terms.length === 0 ? <p className="text-sm text-muted">Nenhum termo cadastrado.</p> : null}
          <ul className="divide-y divide-border">
            {terms.map((t) => (
              <li key={t.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{t.term}</p>
                    <p className="text-xs text-muted">{t.relatedTerms.join(", ")}</p>
                  </div>
                  {t.active ? <Badge color="green">Ativo</Badge> : <Badge color="gray">Inativo</Badge>}
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm text-brand-700 hover:underline">Editar</summary>
                  <div className="mt-3 rounded-md border border-border bg-background p-4">
                    <GlossaryForm item={t} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Novo termo">
          <GlossaryForm />
        </Card>
      </div>
    </>
  );
}
