import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { requirePermission } from "@/lib/server/session";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Importar usuários" };

export default async function ImportUsersPage() {
  await requirePermission("users.manage");
  return (
    <>
      <PageHeader
        title="Importar usuários (CSV)"
        description="Cadastre vários funcionários de uma vez. Cada pessoa recebe o próprio convite por e-mail."
        actions={
          <Link href="/admin/usuarios" className="text-sm text-brand-700 hover:underline">
            Voltar para a lista
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <ImportForm />
        </Card>
        <Card title="Formato do arquivo">
          <p className="text-sm text-muted">
            Salve a planilha como <strong>CSV</strong>. A primeira linha deve ter os títulos das colunas:
          </p>
          <pre className="mt-3 overflow-x-auto rounded bg-brand-50 p-3 text-xs">
{`nome;email;departamento;perfil
Maria Souza;maria@paluama.com.br;Comercial;Funcionário
João Lima;joao@paluama.com.br;Técnico;Gestor documental`}
          </pre>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">
            <li>Separador vírgula ou ponto e vírgula (padrão do Excel em português).</li>
            <li>Perfis aceitos: Administrador, Gestor documental, Funcionário. Em branco = Funcionário.</li>
            <li>E-mails já cadastrados são ignorados.</li>
            <li>Até 500 linhas por arquivo.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
