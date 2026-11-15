import { BrandMark } from "@/components/ui";

/** Telas sem login: entrar, convite, recuperação de senha. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="hidden flex-col justify-between border-r border-border bg-surface p-10 lg:flex">
        <BrandMark size="lg" />
        <div className="max-w-md">
          <div className="mb-5 h-1.5 w-16 rounded-full bg-brand-700" aria-hidden />
          <h2 className="text-3xl font-bold leading-tight text-brand-900">
            Condições contratuais de seguros, consultadas com precisão.
          </h2>
          <p className="mt-4 text-muted">
            Respostas fundamentadas nos documentos aprovados da biblioteca da Paluama, sempre com a fonte e a página
            de origem.
          </p>
        </div>
        <p className="text-xs text-muted">Acesso restrito a colaboradores autorizados da Paluama.</p>
      </aside>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <BrandMark />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
