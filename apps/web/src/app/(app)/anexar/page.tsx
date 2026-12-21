import type { Metadata } from "next";
import { Alert, Card, PageHeader } from "@/components/ui";
import { catalogOptions } from "@/lib/server/library/catalog";
import { maxUploadMb } from "@/lib/server/library/documents";
import { requirePermission } from "@/lib/server/session";
import { SubmitPdfForm } from "./form";

export const metadata: Metadata = { title: "Anexar PDF" };

export default async function SubmitPdfPage() {
  await requirePermission("documents.submit");
  const options = await catalogOptions();
  return (
    <>
      <PageHeader
        title="Anexar PDF"
        description="Recebeu condições gerais que não estão no site da seguradora? Anexe aqui. O coordenador confere antes de o documento valer nas respostas."
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          {options.insurers.length && options.lines.length ? (
            <SubmitPdfForm insurers={options.insurers} lines={options.lines} maxMb={maxUploadMb()} />
          ) : (
            <Alert tone="info">O coordenador ainda não cadastrou seguradoras e ramos.</Alert>
          )}
        </Card>
        <Card title="Antes de enviar">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            <li>Só PDF, completo, sem senha.</li>
            <li>De preferência com texto selecionável (gerado digitalmente). Digitalizado: 300 DPI, páginas retas.</li>
            <li>Arquivos iguais a um que já está na biblioteca são recusados (nada é duplicado).</li>
            <li>Até 20 envios por pessoa por dia.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
