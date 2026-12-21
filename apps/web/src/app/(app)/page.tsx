import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { AI_DISCLAIMER } from "@/lib/server/ai/consult";
import { consultOptions } from "@/lib/server/ai/options";
import { requirePermission } from "@/lib/server/session";
import { getTeamAnswer } from "@/lib/server/team-answers";
import { Consulta, type ConsultaInitial } from "./consulta";

export const metadata: Metadata = { title: "Nova consulta" };

export default async function HomePage({ searchParams }: { searchParams: Promise<{ refazer?: string }> }) {
  const user = await requirePermission("search.use");
  const { refazer } = await searchParams;
  const options = await consultOptions();
  // "Perguntar de novo" a partir das consultas da equipe: preenche a pergunta e os filtros.
  const previous = refazer ? await getTeamAnswer(refazer, { id: user.id, role: user.role }) : null;
  const initial: ConsultaInitial | null = previous
    ? {
        question: previous.question,
        lineId: previous.filters.lineId,
        insurerIds: previous.filters.insurerIds ?? [],
        productId: previous.filters.productId ?? null,
        mode: previous.filters.mode,
        includeHistorical: previous.filters.includeHistorical ?? false,
        referenceDate: previous.filters.referenceDate ?? null,
      }
    : null;
  return (
    <>
      <PageHeader
        title={`Olá, ${user.name.split(" ")[0]}`}
        description="Pesquise coberturas, exclusões, franquias e condições nos documentos aprovados das seguradoras."
      />
      <Consulta options={options} disclaimer={AI_DISCLAIMER} initial={initial} />
    </>
  );
}
