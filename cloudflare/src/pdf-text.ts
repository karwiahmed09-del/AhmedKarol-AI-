export interface PdfTextItem {
  str?: unknown;
  transform?: unknown;
}

/**
 * Preserve PDF line boundaries using each text item's baseline coordinate.
 * pdf.js returns items in reading order; grouping adjacent items by Y retains
 * headings and clauses without reordering Arabic right-to-left text.
 */
export function pdfTextLines(items: PdfTextItem[]): string {
  const lines: Array<{ y: number | null; text: string }> = [];

  for (const item of items) {
    const value = typeof item.str === "string"
      ? item.str.replace(/\s+/g, " ").trim()
      : "";
    if (!value) continue;

    const transform = Array.isArray(item.transform) ? item.transform : null;
    const rawY = transform?.[5];
    const y = typeof rawY === "number" && Number.isFinite(rawY) ? rawY : null;
    const current = lines[lines.length - 1];

    if (!current) {
      lines.push({ y, text: value });
    } else if (y !== null && current.y !== null && Math.abs(y - current.y) > 2.5) {
      lines.push({ y, text: value });
    } else {
      if (current.y === null && y !== null) current.y = y;
      current.text += " " + value;
    }
  }

  return lines.map((line) => line.text).join("\n");
}
