import Link from "next/link";
import { requireUser } from "@/lib/server/session";
import { can, ROLE_LABELS } from "@/lib/shared/permissions";
import { signOutAction } from "./actions";
import { Navigation, type NavItem } from "./navigation";

// Sempre gerada na hora (depende de quem está logado).
export const dynamic = "force-dynamic";

/** Estrutura das telas internas. Toda página aqui exige login (verificado no servidor). */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  const items: NavItem[] = [
    { href: "/", label: "Nova consulta", section: "principal" },
    { href: "/historico", label: "Minhas consultas", section: "principal" },
    { href: "/consultas", label: "Consultas da equipe", section: "principal" },
  ];
  if (can(user.role, "documents.manage")) {
    items.push({ href: "/biblioteca", label: "Documentos", section: "biblioteca" });
    items.push({ href: "/anexar", label: "Anexar PDF", section: "biblioteca" });
    items.push({ href: "/biblioteca/catalogo", label: "Catálogo", section: "biblioteca" });
    items.push({ href: "/biblioteca/glossario", label: "Glossário", section: "biblioteca" });
    items.push({ href: "/biblioteca/fontes", label: "Páginas das seguradoras", section: "biblioteca" });
  } else if (can(user.role, "documents.submit")) {
    // Quem não vê a biblioteca (funcionário) encontra o envio de PDF no menu principal.
    items.push({ href: "/anexar", label: "Anexar PDF", section: "principal" });
  }
  if (can(user.role, "users.manage")) items.push({ href: "/admin/usuarios", label: "Usuários", section: "administracao" });
  if (can(user.role, "reports.view")) items.push({ href: "/admin/relatorios", label: "Relatórios", section: "administracao" });
  if (can(user.role, "audit.view")) items.push({ href: "/admin/auditoria", label: "Auditoria", section: "administracao" });
  if (can(user.role, "settings.manage")) items.push({ href: "/admin/configuracoes", label: "Configurações", section: "administracao" });

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <Navigation items={items} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-end gap-3 border-b border-border bg-surface px-4 py-3 sm:px-8 print:hidden">
          <Link href="/minha-conta" className="text-right text-sm hover:underline">
            <span className="block font-medium text-foreground">{user.name}</span>
            <span className="block text-xs text-muted">{ROLE_LABELS[user.role]}</span>
          </Link>
          <form action={signOutAction}>
            <button type="submit" className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-brand-50">
              Sair
            </button>
          </form>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-8 print:max-w-none print:p-0">{children}</main>
      </div>
    </div>
  );
}
