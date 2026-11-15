import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { catalogOptions } from "@/lib/server/library/catalog";
import { getDocumentDetail, maxUploadMb } from "@/lib/server/library/documents";
import { requirePermission } from "@/lib/server/session";
import { NewDocumentForm, NewVersionForm } from "./upload-form";

export const metadata: Metadata = { title: "Enviar documento" };

function Guidelines() {
  return (
    <Card title="Antes de enviar">
      <div className="space-y-4 text-sm">
        <div>
          <p className="font-semibold text-brand-900">Formato preferencial</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
            <li>PDF com texto selecionável (gerado digitalmente).</li>
            <li>Documento completo, páginas na ordem e na orientação correta.</li>
            <li>Texto legível, sem cortes nem páginas faltando.</li>
            <li>Sem senha ou restrição de leitura.</li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-brand-900">Documentos digitalizados</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
            <li>Resolução de 300 DPI, páginas alinhadas e com bom contraste.</li>
            <li>Escala de cinza (ou colorido, se necessário).</li>
            <li>Evite fotos inclinadas, sombras, reflexos e arquivos muito comprimidos.</li>
          </ul>
        </div>
        <p className="rounded-md bg-brand-50 p-3 text-brand-900">
          Depois do envio, o sistema confere o arquivo, extrai o texto (com OCR quando preciso) e aponta problemas. O
          documento <strong>só fica disponível para consulta depois de revisado e aprovado</strong>.
        </p>
      </div>
    </Card>
  );
}

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ documento?: string }> }) {
  await requirePermission("documents.manage");
  const { documento } = await searchParams;
  const maxMb = maxUploadMb();

  if (documento) {
    if (!/^[0-9a-f-]{36}$/i.test(documento)) notFound();
    const doc = await getDocumentDetail(documento);
    if (!doc) notFound();
    return (
      <>
        <PageHeader
          title="Nova versão"
          description={`${doc.title} — ${doc.insurerName} · ${doc.lineName}. As versões anteriores continuam guardadas.`}
          actions={<Link href={`/biblioteca/documentos/${doc.id}`} className="text-sm text-brand-700 hover:underline">Voltar ao documento</Link>}
        />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card><NewVersionForm documentId={doc.id} maxMb={maxMb} /></Card>
          <Guidelines />
        </div>
      </>
    );
  }

  const options = await catalogOptions();
  return (
    <>
      <PageHeader
        title="Enviar documento"
        description="Cadastre um novo documento contratual. Para atualizar um documento que já existe, abra-o e use “Enviar nova versão”."
        actions={<Link href="/biblioteca" className="text-sm text-brand-700 hover:underline">Voltar à biblioteca</Link>}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          {options.insurers.length === 0 || options.lines.length === 0 ? (
            <p className="text-sm text-muted">
              Cadastre antes ao menos uma seguradora e um ramo no{" "}
              <Link href="/biblioteca/catalogo" className="text-brand-700 hover:underline">Catálogo</Link>.
            </p>
          ) : (
            <NewDocumentForm options={options} maxMb={maxMb} />
          )}
        </Card>
        <Guidelines />
      </div>
    </>
  );
}
