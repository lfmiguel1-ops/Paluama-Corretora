import type { Metadata } from "next";
import { Alert, Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Nova consulta" };

export default async function HomePage() {
  const user = await requireUser();
  return (
    <>
      <PageHeader
        title={`Olá, ${user.name.split(" ")[0]}`}
        description="Pesquise coberturas, exclusões, franquias e condições nos documentos aprovados das seguradoras."
      />
      <Card title="Consulta aos documentos">
        <Alert tone="info">
          A pesquisa com inteligência artificial será liberada na Etapa 4, depois que a biblioteca de documentos
          (Etapa 3) estiver pronta e aprovada.
        </Alert>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Escolha do ramo, seguradora e produto.</li>
          <li>Pergunta em linguagem natural, com respostas em português.</li>
          <li>Fontes com documento, versão e página, abrindo o PDF no ponto citado.</li>
          <li>Comparação entre seguradoras em tabela.</li>
        </ul>
      </Card>
    </>
  );
}
