"use client";

import { Button } from "@/components/ui";

export function PrintButton() {
  return (
    <Button type="button" variant="secondary" className="min-h-9 text-xs" onClick={() => window.print()}>
      Imprimir / salvar em PDF
    </Button>
  );
}
