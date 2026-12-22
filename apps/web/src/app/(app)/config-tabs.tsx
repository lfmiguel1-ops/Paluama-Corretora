import Link from "next/link";
import { requireUser } from "@/lib/server/session";
import { can, type Permission } from "@/lib/shared/permissions";

/** Abas de "Configurações": reúnem telas pouco usadas, fora do menu principal. */
export const CONFIG_TABS: Array<{ key: string; label: string; href: string; permission: Permission }> = [
  { key: "geral", label: "Geral", href: "/admin/configuracoes", permission: "settings.manage" },
  { key: "ramos", label: "Ramos e seguradoras", href: "/biblioteca/catalogo", permission: "documents.manage" },
  { key: "glossario", label: "Glossário", href: "/biblioteca/glossario", permission: "documents.manage" },
  { key: "relatorios", label: "Relatórios", href: "/admin/relatorios", permission: "reports.view" },
  { key: "auditoria", label: "Auditoria", href: "/admin/auditoria", permission: "audit.view" },
];

export async function ConfigTabs({ current }: { current: string }) {
  const user = await requireUser();
  const tabs = CONFIG_TABS.filter((t) => can(user.role, t.permission));
  return (
    <nav className="mb-6 flex flex-wrap gap-1 border-b border-border" aria-label="Seções de configurações">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? "page" : undefined}
          className={`-mb-px border-b-2 px-4 py-2 text-sm ${t.key === current ? "border-brand-700 font-semibold text-brand-700" : "border-transparent text-muted hover:text-foreground"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
