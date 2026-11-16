/**
 * Leitura e escrita de CSV (planilha), sem dependências.
 * Aceita o formato do Excel em português (separador ";") e o padrão internacional (","),
 * campos entre aspas com quebras de linha e o marcador BOM do início do arquivo.
 */

export function detectDelimiter(text: string): ";" | "," | "\t" {
  const firstLine = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  const counts = { ";": 0, ",": 0, "\t": 0 } as Record<";" | "," | "\t", number>;
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch as ";" | "," | "\t"] += 1;
  }
  return (Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] as ";" | "," | "\t");
}

export function parseCsv(input: string, delimiter = detectDelimiter(input)): string[][] {
  const text = input.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Linhas totalmente vazias (comuns no fim de planilhas) são ignoradas.
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function escapeField(value: string, delimiter: string): string {
  // Evita que o Excel interprete o conteúdo como fórmula.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /["\r\n]/.test(safe) || safe.includes(delimiter) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV pronto para abrir no Excel em português (BOM + ";"). */
export function toCsv(rows: Array<Array<string | number | null | undefined>>, delimiter = ";"): string {
  return (
    "﻿" +
    rows.map((r) => r.map((v) => escapeField(v == null ? "" : String(v), delimiter)).join(delimiter)).join("\r\n") +
    "\r\n"
  );
}
