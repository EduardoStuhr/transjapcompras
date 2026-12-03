// O Excel interpreta como fórmula mesmo algumas células entre aspas.
export function csv(rows: (string | number | null)[][]) {
  const cell = (value: string | number | null) => {
    let s = String(value ?? "");
    if (/^[\s]*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map((row) => row.map(cell).join(";")).join("\r\n");
}
