import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card, PageHeader } from "@/components/ui";
import { catalogOptions, listInsurers, listLinesWithModalities, listProducts } from "@/lib/server/library/catalog";
import { requirePermission } from "@/lib/server/session";
import { InsurerForm, LineForm, ModalityForm, ProductForm } from "./forms";
import { ConfigTabs } from "@/app/(app)/config-tabs";


export const metadata: Metadata = { title: "Catálogo" };

const TABS = [
  { key: "seguradoras", label: "Seguradoras" },
  { key: "ramos", label: "Ramos e modalidades" },
  { key: "produtos", label: "Produtos" },
] as const;

function Status({ active }: { active: boolean }) {
  return active ? <Badge color="green">Ativo</Badge> : <Badge color="gray">Inativo</Badge>;
}

function EditDetails({ children }: { children: React.ReactNode }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm text-brand-700 hover:underline">Editar</summary>
      <div className="mt-3 rounded-md border border-border bg-background p-4">{children}</div>
    </details>
  );
}

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ aba?: string }> }) {
  await requirePermission("documents.manage");
  const { aba = "seguradoras" } = await searchParams;
  const tab = TABS.some((t) => t.key === aba) ? aba : "seguradoras";

  return (
    <>
      <ConfigTabs current="ramos" />
      <PageHeader
        title="Catálogo"
        description="Seguradoras, ramos, modalidades e produtos usados para organizar a biblioteca. Itens inativos deixam de aparecer nos formulários, mas o histórico é preservado."
      />
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Seções do catálogo">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/biblioteca/catalogo?aba=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm ${tab === t.key ? "border-brand-700 bg-brand-50 font-semibold text-brand-700" : "border-border bg-surface hover:bg-background"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === "seguradoras" ? <InsurersTab /> : tab === "ramos" ? <LinesTab /> : <ProductsTab />}
    </>
  );
}

async function InsurersTab() {
  const insurers = await listInsurers();
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card title={`Seguradoras (${insurers.length})`}>
        {insurers.length === 0 ? <p className="text-sm text-muted">Nenhuma seguradora cadastrada.</p> : null}
        <ul className="divide-y divide-border">
          {insurers.map((i) => (
            <li key={i.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{i.name}</p>
                  <p className="text-xs text-muted">{[i.legalName, i.susepCode && `SUSEP ${i.susepCode}`].filter(Boolean).join(" · ") || "—"}</p>
                </div>
                <Status active={i.active} />
              </div>
              <EditDetails>
                <InsurerForm insurer={i} />
              </EditDetails>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Nova seguradora">
        <InsurerForm />
      </Card>
    </div>
  );
}

async function LinesTab() {
  const lines = await listLinesWithModalities();
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card title={`Ramos (${lines.length})`}>
        {lines.length === 0 ? <p className="text-sm text-muted">Nenhum ramo cadastrado.</p> : null}
        <ul className="divide-y divide-border">
          {lines.map((l) => (
            <li key={l.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{l.name}</p>
                <Status active={l.active} />
              </div>
              {l.keywords.length ? <p className="mt-1 text-xs text-muted">Palavras-chave: {l.keywords.join(", ")}</p> : null}
              <p className="mt-1 text-xs text-muted">
                Modalidades: {l.modalities.length ? l.modalities.map((m) => m.name + (m.active ? "" : " (inativa)")).join(", ") : "nenhuma"}
              </p>
              <EditDetails>
                <div className="flex flex-col gap-5">
                  <LineForm line={l} />
                  <div className="border-t border-border pt-4">
                    <ModalityForm lineId={l.id} />
                  </div>
                  {l.modalities.map((m) => (
                    <ModalityForm key={m.id} lineId={l.id} modality={m} />
                  ))}
                </div>
              </EditDetails>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Novo ramo">
        <LineForm />
      </Card>
    </div>
  );
}

async function ProductsTab() {
  const [products, options] = await Promise.all([listProducts(), catalogOptions()]);
  const missing = options.insurers.length === 0 || options.lines.length === 0;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card title={`Produtos (${products.length})`}>
        {products.length === 0 ? <p className="text-sm text-muted">Nenhum produto cadastrado.</p> : null}
        <ul className="divide-y divide-border">
          {products.map((p) => (
            <li key={p.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{p.name}</p>
                  <p className="text-xs text-muted">
                    {p.insurerName} · {p.lineName}
                    {p.modalityName ? ` · ${p.modalityName}` : ""}
                    {p.code ? ` · código ${p.code}` : ""}
                  </p>
                </div>
                <Status active={p.active} />
              </div>
              <EditDetails>
                <ProductForm product={p} insurers={options.insurers} lines={options.lines} />
              </EditDetails>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Novo produto">
        {missing ? (
          <p className="text-sm text-muted">Cadastre antes ao menos uma seguradora e um ramo ativos.</p>
        ) : (
          <ProductForm insurers={options.insurers} lines={options.lines} />
        )}
      </Card>
    </div>
  );
}
