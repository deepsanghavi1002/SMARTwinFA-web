/**
 * One rule for a list that shows more than the stored text ("PCS (Pieces)"): a combo query adds a
 * column named label_extra, and the drop-down lists "text (extra)" while the cell still holds and
 * saves only the text. Used by the masters, the entry screens and the small entries.
 */
export const LABEL_COLUMN = "label_extra";

/** The drop-down text for an entry, or undefined when it has no extra part. */
export function comboLabel(text: string, extra: unknown): string | undefined {
  const more = String(extra ?? "").trim();
  return more === "" || more === text.trim() ? undefined : `${text} (${more})`;
}

/** The label of a query row that carries a label_extra column. */
export function rowLabel(text: string, row: Record<string, unknown>): string | undefined {
  const key = Object.keys(row).find((name) => name.toLowerCase() === LABEL_COLUMN);
  return key === undefined ? undefined : comboLabel(text, row[key]);
}
