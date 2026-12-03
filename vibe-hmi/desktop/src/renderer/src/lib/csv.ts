/**
 * 把一张二维表变成 CSV 文本。
 * 开头带 BOM（Excel 才会按 UTF-8 读中文）；值里有逗号、引号、换行的加引号，引号写成两个；行之间用 CRLF
 */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (value: string | number | null | undefined): string => {
    const text = value === null || value === undefined ? '' : String(value)
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`
}
