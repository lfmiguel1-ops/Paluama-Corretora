/**
 * Validação das citações: o modelo só aponta identificadores ([T3]); quem monta a referência
 * (seguradora, documento, versão, página) é o servidor, a partir do banco. Identificadores que
 * não foram enviados ao modelo são removidos e registrados.
 */
export interface CitationResult {
  /** Texto com as citações normalizadas ([T1][T3]) e sem as inválidas. */
  text: string;
  /** Identificadores válidos, na ordem da primeira citação. */
  cited: string[];
  /** Identificadores inventados ou fora da lista (removidos do texto). */
  invalid: string[];
}

const GROUP = /\[\s*(T\s*\d+(?:\s*[,;]\s*T?\s*\d+)*)\s*\]/gi;

export function validateCitations(text: string, allowed: Set<string>): CitationResult {
  const cited: string[] = [];
  const invalid: string[] = [];
  const out = text.replace(GROUP, (_match, inner: string) => {
    const ids = inner
      .split(/[,;]/)
      .map((p) => `T${p.replace(/[^\d]/g, "")}`)
      .filter((id) => id !== "T");
    const valid = ids.filter((id) => allowed.has(id));
    for (const id of ids) {
      if (!allowed.has(id)) {
        if (!invalid.includes(id)) invalid.push(id);
      } else if (!cited.includes(id)) {
        cited.push(id);
      }
    }
    return valid.map((id) => `[${id}]`).join("");
  });
  return { text: out, cited, invalid };
}
