import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { AI_DISCLAIMER } from "@/lib/server/ai/consult";
import { consultOptions } from "@/lib/server/ai/options";
import { requirePermission } from "@/lib/server/session";
import { Consulta } from "./consulta";

export const metadata: Metadata = { title: "Nova consulta" };

export default async function HomePage() {
  const user = await requirePermission("search.use");
  const options = await consultOptions();
  return (
    <>
      <PageHeader
        title={`Olá, ${user.name.split(" ")[0]}`}
        description="Pesquise coberturas, exclusões, franquias e condições nos documentos aprovados das seguradoras."
      />
      <Consulta options={options} disclaimer={AI_DISCLAIMER} />
    </>
  );
}
