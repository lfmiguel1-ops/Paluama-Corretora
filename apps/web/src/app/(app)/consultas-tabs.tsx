import Link from "next/link";

/** "Minhas" e "Da equipe" numa só entrada do menu (Consultas). */
export function ConsultasTabs({ current }: { current: "minhas" | "equipe" }) {
  const tabs = [
    { key: "minhas", label: "Minhas consultas", href: "/historico" },
    { key: "equipe", label: "Da equipe", href: "/consultas" },
  ] as const;
  return (
    <nav className="mb-6 flex flex-wrap gap-1 border-b border-border" aria-label="Consultas">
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
