"use client";

import { useState } from "react";
import { Alert, Button } from "@/components/ui";

/** Mostrado só quando o e-mail falhou: o administrador pode repassar o link por outro canal seguro. */
export function InvitationLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Alert tone="warning">
      <p className="mb-2">
        Verifique a configuração de e-mail (SMTP). Enquanto isso, você pode copiar o link do convite e entregá-lo
        pessoalmente ao funcionário. O link é pessoal e vale por 72 horas.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="max-w-full overflow-x-auto rounded bg-white/70 px-2 py-1 text-xs">{url}</code>
        <Button
          type="button"
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          {copied ? "Copiado" : "Copiar link"}
        </Button>
      </div>
    </Alert>
  );
}
