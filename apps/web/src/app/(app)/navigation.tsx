"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "@/components/ui";

export interface NavItem {
  href: string;
  label: string;
  section: "principal" | "biblioteca" | "administracao";
  /** Outros endereços em que este item fica marcado (ex.: abas). */
  match?: string[];
}

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

function isActive(pathname: string, item: NavItem, all: NavItem[]) {
  const href = item.href;
  if (href === "/") return pathname === "/";
  if (item.match?.some((m) => under(pathname, m))) return true;
  if (all.some((i) => i !== item && i.match?.some((m) => under(pathname, m)))) return false;
  if (!(pathname === href || pathname.startsWith(`${href}/`))) return false;
  // Se um item mais específico também combina (ex.: /biblioteca/catalogo), ele é que fica ativo.
  return !all.some((i) => i.href !== href && i.href.startsWith(`${href}/`) && (pathname === i.href || pathname.startsWith(`${i.href}/`)));
}

function NavLinks({ items, pathname, onNavigate }: { items: NavItem[]; pathname: string; onNavigate?: () => void }) {
  const sections: Array<{ key: NavItem["section"]; title: string }> = [
    { key: "principal", title: "Consulta" },
    { key: "biblioteca", title: "Biblioteca" },
    { key: "administracao", title: "Administração" },
  ];
  return (
    <nav aria-label="Menu principal" className="flex flex-col gap-6">
      {sections.map(({ key, title }) => {
        const sectionItems = items.filter((i) => i.section === key);
        if (sectionItems.length === 0) return null;
        return (
          <div key={key}>
            <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
            <ul className="flex flex-col gap-1">
              {sectionItems.map((item) => {
                const active = isActive(pathname, item, items);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={`block rounded-md border-l-4 px-3 py-2 text-sm ${
                        active
                          ? "border-brand-700 bg-brand-50 font-semibold text-brand-700"
                          : "border-transparent text-foreground hover:bg-background"
                      }`}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** Menu lateral fixo no computador e recolhível no celular. */
export function Navigation({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <>
      <aside className="hidden w-64 shrink-0 flex-col gap-8 border-r border-border bg-surface p-5 lg:flex print:hidden">
        <BrandMark />
        <NavLinks items={items} pathname={pathname} />
      </aside>

      <div className="flex items-center justify-between border-b border-border bg-surface px-4 py-3 lg:hidden print:hidden">
        <BrandMark />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="menu-movel"
          className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground"
        >
          {open ? "Fechar" : "Menu"}
        </button>
      </div>
      {open ? (
        <div id="menu-movel" className="border-b border-border bg-surface px-4 py-4 lg:hidden">
          <NavLinks items={items} pathname={pathname} onNavigate={() => setOpen(false)} />
        </div>
      ) : null}
    </>
  );
}
