/**
 * Copy / Paste selection (web only): the accounts, products and addons ticked in one report, ticked again in another. A help list has the
 * same name and code column in every report (account: code, product: prod_key, addon: sub_code ...), so the codes carry over. The group that
 * shows a list is remembered too: a report reads a list only while its group is ticked.
 */

/** The book list is left out: the books belong to the report, not to the choice of masters. */
export const COPY_SKIPPED_GRIDS: ReadonlySet<string> = new Set(["C1HelpBook"]);

export type CopiedGroup = Readonly<{ text: string; value: string }>;
export type CopiedList = Readonly<{ grid: string; keys: readonly string[]; groups: readonly CopiedGroup[] }>;
export type CopiedTicks = Readonly<{ from: string; lists: readonly CopiedList[] }>;

/** A list of the report and the row keys it offers (an addon row is keyed by its field and code together). */
export type PasteHelp = Readonly<{ grid: string; offered: readonly string[] }>;
/** A group of the report: `key` is how the screen ticks it, `showControls` the list it shows. */
export type PasteGroup = Readonly<{ key: string; text: string; value: string; showControls: string }>;

export type PasteResult = Readonly<{
  /** The report's lists to tick, grid to codes. */
  ticks: Readonly<Record<string, readonly string[]>>;
  /** The groups ticked after the paste. */
  groups: readonly string[];
  ticked: number;
  /** Copied names this report's lists do not offer. */
  missing: number;
}>;

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * What a paste ticks. A list the report has no help or no group for is counted as missing. A report that takes one group at a time
 * (`single`, the multi reports) takes the first list that fits.
 */
export function pasteTicks(copied: CopiedTicks, helps: readonly PasteHelp[], groups: readonly PasteGroup[], ticked: readonly string[], single: boolean): PasteResult {
  const ticks: Record<string, string[]> = {};
  let next = [...ticked];
  let count = 0;
  let missing = 0;
  for (const list of copied.lists) {
    const help = helps.find((candidate) => candidate.grid === list.grid);
    const offered = new Set(help?.offered ?? []);
    const keys = list.keys.filter((key) => offered.has(key));
    const fitting = groups.filter((group) => group.showControls === list.grid);
    // The groups the names were ticked under (an addon's own field), else any group that shows the list.
    const wanted = list.groups.flatMap((copiedGroup) => fitting.find((group) => same(group.text, copiedGroup.text)) ?? fitting.find((group) => group.value === copiedGroup.value) ?? []);
    const open = fitting.some((group) => next.includes(group.key));
    const show = wanted.length > 0 ? wanted : open ? [] : fitting.slice(0, 1);
    // A report with groups but none for this list would not read it.
    if (keys.length === 0 || (groups.length > 0 && fitting.length === 0) || (single && count > 0)) {
      missing += list.keys.length;
      continue;
    }
    ticks[list.grid] = keys;
    count += keys.length;
    missing += list.keys.length - keys.length;
    if (single) next = [(show[0] ?? fitting.find((group) => next.includes(group.key)) ?? fitting[0])?.key].filter((key): key is string => Boolean(key));
    else for (const group of show) if (!next.includes(group.key)) next.push(group.key);
  }
  return { ticks, groups: next, ticked: count, missing };
}
