/** Formatação usada tanto na página (servidor) quanto no formulário da lista (navegador). */
export function fileName(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? url);
  } catch {
    return url;
  }
}

export const fmtDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : null);
