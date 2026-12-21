import type { Loader } from "../master-program/load";
import type { OutputColumn, OutputRow, ReportOutput } from "./types";

/**
 * Accountwise Multi Reports, Monthly Balance (the Trial Balance's Month format): the Trial Balance cannot group by an addon, so for an addon
 * subject it is run for the parties that carry the values and the party rows are put under a heading for each value, with a subtotal for it
 * (the figures the Final Total adds: openings, debits and credits; a closing balance is not added up). Widths are the screen's own:
 * the opening, each month's debit, credit and closing balance 110 (stored /1.2, as the grid draws 1.2 x), each month's DR/CR 50.
 */
export type AddonGroup = Readonly<{ name: string; codes: readonly number[] }>;

const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const figure = (text: string | undefined) => Number((text ?? "").replace(/,/g, "")) || 0;
const stored = (shown: number) => Math.round(shown / 1.2);

export async function groupMonthlyByAddon(loader: Loader, output: ReportOutput, caption: string, groups: readonly AddonGroup[]): Promise<ReportOutput> {
  const all = [...new Set(groups.flatMap((group) => group.codes))];
  const codeOf = new Map<string, number>();
  if (all.length > 0) {
    const found = await loader.readTable(`SELECT code, BTRIM(name) AS name FROM |sys.db|account WHERE code = ANY($1::int[])`, [all]);
    for (const row of found ?? []) codeOf.set(String((row as Record<string, unknown>).name), Number((row as Record<string, unknown>).code));
  }
  const total = output.rows.find((row) => row.kind === "total");
  const summed = output.columns.map((column) => column.key).filter((key) => key !== "NAME" && (total?.values[key] ?? "") !== "");
  const parties = output.rows.filter((row) => row.kind === "data");
  const rows: OutputRow[] = [];
  const used = new Set<OutputRow>();
  for (const group of [...groups].sort((a, b) => a.name.localeCompare(b.name))) {
    const members = parties.filter((row) => group.codes.includes(codeOf.get((row.values.NAME ?? "").trim()) ?? -1));
    if (members.length === 0) continue;
    members.forEach((row) => used.add(row));
    rows.push({ kind: "data", level: -2, rowType: "ADDON_1", values: { NAME: `* ${group.name}` }, ledKey: 0, processKey: 0 });
    rows.push(...members);
    const sums: Record<string, string> = { NAME: `* Subtotal For : ${group.name}` };
    for (const key of summed) sums[key] = money.format(members.reduce((sum, row) => sum + figure(row.values[key]), 0));
    rows.push({ kind: "subtotal", level: 0, rowType: "", values: sums, ledKey: 0, processKey: 0 });
  }
  // A party with no addon value among those chosen (should not happen) stays after the groups.
  rows.push(...parties.filter((row) => !used.has(row)));
  if (total) rows.push(total);
  return {
    ...output,
    rows,
    groups: ["SMART_SELECTED_ADDON1"],
    headingCaptions: { ...output.headingCaptions, ADDON_1: caption },
    headingLevels: { ADDON_1: 0 },
    headingColours: { ...output.headingColours, ADDON_1: output.headingColours.ADDON_1 ?? output.headingColours.AC ?? "" },
    levelColours: { ...output.levelColours, "0": output.levelColours["0"] ?? output.levelColours["-1"] ?? "" },
  };
}

/** The opening, each month's debit, credit and closing balance 110 wide on screen, each month's DR/CR 50. */
export function monthlyWidths(output: ReportOutput): ReportOutput {
  const month = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) /i;
  const width = (column: OutputColumn) => {
    if (column.key === "OPENING_BAL") return stored(110);
    if (month.test(column.key)) return /DR_CR$/i.test(column.key) ? stored(50) : stored(110);
    return column.width;
  };
  return { ...output, columns: output.columns.map((column) => ({ ...column, width: width(column) })) };
}
