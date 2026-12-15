"use client";

import { activeScope, activeById, useWindowCloser } from "../ui/activeWindow";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useStartupSelection } from "../startup/StartupGate";
import { formatDesktopDate, getPermission, parseDesktopDate, toDecimal, toText } from "../../lib/master-program/legacy";
import type { PermissionSource } from "../../lib/master-program/legacy";
import type { EntryColumn, EntryDefinition, EntryGrid, EntryOption, SaveOutcome } from "../../lib/small-entry/types";
import { smallEntryCall } from "./api";
import { commitCell, isNumberColumn, sameValue, shownValue, typingAllowed } from "./cells";
import type { CellCommit } from "./cells";
import { FilterButton, FilterPopup, useColumnFilters } from "../grid/ColumnFilter";
import { editorKindOf, useEditorTools } from "../grid/EditorTools";
import { filterHolds, kindOfFieldType, sortedDistinct } from "../grid/filter";
import { selectionTotals as totalsOf } from "../grid/totals";
import { findKindOfType, useTypeFind } from "../grid/typeFind";
import type { FindKind } from "../grid/typeFind";
import { messageBox } from "../ui/MessageBox";
import { HotkeyLabel, useAltHotkeys } from "../ui/hotkeys";
import { Icon } from "../ui/Icon";
import { SearchCombo } from "../ui/SearchCombo";
import { ArrangeColumns } from "../grid/ArrangeColumns";
import { comboPlace } from "../grid/comboPlace";
import { exportTableFrom, NOT_SUMMED } from "../grid/exportTable";
import { GridButtons } from "../grid/GridButtons";
import { LogViewer } from "../grid/LogViewer";
import { RowFilterButton, rowFilterHolds } from "../grid/RowFilter";
import { pickKindOf, ROW_PICK_HINT, useRowPick } from "../grid/RowPick";
import type { RowFilter } from "../grid/RowFilter";
import type { LogTable } from "../grid/LogViewer";
import { BillsGrid } from "./BillsGrid";
import { confirmLeave, refreshQuestion } from "../grid/prompts";
import { nextOpenCell, rowChanged } from "../grid/rows";
import { GridCombo } from "../grid/GridCombo";
import type { GridComboPlace } from "../grid/GridCombo";
import { useColumnLayout } from "../grid/useColumnLayout";
import { useGridOutput } from "../grid/useGridOutput";
import { useLookupSource } from "../grid/useLookupSource";
import { headCurrent } from "../grid/headCursor";
import { isTimeCaption, normalizeTime, TIME_MESSAGE, timeTyping } from "../grid/timeInput";
import { closedByRow, dropPadding, duplicateInGrid, fitCase, keyPress, numberRules, pairedMessage, rowRuled, styleCase, typingAllowed as setupAllows, validate } from "../grid/rules";
import { tooltipText, zeroAsBlank } from "../grid/cellText";
import { remainingAfterKey, typeAtCaret } from "../grid/caret";
import { keepGridFocus } from "../grid/focus";
import { findNextCell } from "../grid/find";
import { columnLefts, frozenCell, revealColumn, ROW_MARKER_WIDTH } from "../grid/frozen";
import { columnText, copyCell as copyOf, gridText, pastedMessage, pasteValue } from "../grid/clipboard";
import type { CopiedCell } from "../grid/clipboard";
import { cellAt, columnMenuItems, freezeMenuItems, GridMenu } from "../grid/GridMenu";
import type { GridMenuPlace } from "../grid/GridMenu";
import { BLANK_COMPULSORY_TITLE, blankCompulsory } from "../grid/compulsory";
import { FoundText } from "../grid/FoundText";
import { DateField } from "../grid/DateField";
import { BANK_RECO, recoDateProblem } from "../../lib/small-entry/bankReco";

/** Production Planing: entered for today only, and only inside the open accounting year. */
const PRODUCTION_PLANING = 35;
const PERIOD_MESSAGE = "Date out of accounting period";
import { ENTRY_APPROVED, isLocked, LOCKED_BOOK, PARTY_STOP_MESSAGE } from "../../lib/small-entry/approval";

/**
 * Small_Entry, the one screen every SMALL_ENTRY menu opens (Godown Opening, Journal Entry,
 * Payment Allotment, ...). The menu names an entry_properties entry; its first combo, header
 * controls, grid columns and what Save writes all come from that entry's setup.
 *
 * Flow, as on the desktop: choose the header (first combo and controls), leave the first
 * combo (Enter or Show) to fill the grid, edit the open cells, Save. After a save the grid
 * clears and the header is ready for the next one.
 *
 * The grid's behaviour is the shared grid library's (features/grid), the same as the master's
 * Update grid: typing and validation rules from each column's entry_grid_body setup, row rules
 * that close cells, copy / paste, the right-click menu, frozen columns, search, filters, output.
 */

const ROW_HEIGHT = 22;

type SaveReply = SaveOutcome & { needs?: "edit-password" };
type Cursor = { row: number; col: number };

/** A record's value by field name, whatever case the query gave the column. */
/** The record's own spelling of a column's key (the query's case), else the name as given. */
const LY_OUTSTANDING_ENTRY = 9;
const valueKeyOf = (record: Readonly<Record<string, string>>, name: string): string => Object.keys(record).find((candidate) => candidate.toLowerCase() === name.toLowerCase()) ?? name;

/** Entries whose rows keep a PDF or JPEG in <company>_IMAGE.DOCUMENT_UPLOAD (F7 views it). */
const DOCUMENT_ENTRIES: ReadonlySet<number> = new Set([43, 57, 60, 64]);

function valueIn(record: Readonly<Record<string, string>> | undefined, name: string): string | undefined {
  if (!record) return undefined;
  const lower = name.split(".").pop()!.trim().toLowerCase();
  const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === lower);
  return key === undefined ? undefined : record[key];
}

/**
 * A list column's entries for one row. Last Year Account Outstanding's Series list shows only the series of the row's Book (each Book entry
 * carries its series); with no Book chosen yet it shows them all.
 */
function listFor(column: EntryColumn | undefined, record: Record<string, string> | undefined, columns: readonly EntryColumn[]): readonly EntryOption[] | undefined {
  const options = column?.options;
  // Only the Series list is narrowed; the Book list always shows every book.
  if (!options || !record || column.key.toLowerCase() !== "doc_series") return options;
  const bookColumn = columns.find((candidate) => candidate.key.toLowerCase() === "book");
  const chosen = bookColumn ? (record[bookColumn.key] ?? "").trim() : "";
  const ids = chosen === "" ? undefined : bookColumn?.options?.find((option) => option.text === chosen)?.series;
  return ids ? options.filter((option) => ids.includes(`${option.value}|${option.text.trim()}`)) : options;
}

/** Payment Manual Allot: the name entered last above this row (else the last one entered anywhere), where the Account Name list starts. */
function lastNameEntered(records: readonly Record<string, string>[], deleted: ReadonlySet<number>, index: number | undefined): string {
  const nameOf = (at: number) => (records[at]?.name ?? records[at]?.NAME ?? "").trim();
  const named = (at: number) => !deleted.has(at) && nameOf(at) !== "";
  const above = index === undefined ? undefined : [...records.keys()].filter((at) => at < index && named(at)).pop();
  const last = above ?? [...records.keys()].filter((at) => at !== index && named(at)).pop();
  return last === undefined ? "" : nameOf(last);
}

/** The first combo's last choice per entry, company and user, kept in this browser. */
const firstKey = (selection: { companyId: string | number; loginName: string } | null, entryName: string) => `smartwinfa.se.first.${selection?.companyId ?? ""}.${selection?.loginName ?? ""}.${entryName}`;
function lastFirst(selection: { companyId: string | number; loginName: string } | null, entryName: string): { text: string; value: string } | null {
  try { return JSON.parse(localStorage.getItem(firstKey(selection, entryName)) ?? "null"); } catch { return null; }
}
function rememberFirst(selection: { companyId: string | number; loginName: string } | null, entryName: string, option: { text: string; value: string }) {
  try { localStorage.setItem(firstKey(selection, entryName), JSON.stringify({ text: option.text, value: option.value })); } catch { /* private window: nothing is kept */ }
}

/**
 * A quantity-type number column: type N or C, but not money. The setup does not mark money, so a
 * column of two decimals (rupees and paise) is money and keeps its buttons; counts and quantities
 * (0, 3, 4 places) edit plain and open the calculator only from a sign.
 */
const plainNumber = (column: { fieldType: string; decimals: number }) => (column.fieldType === "N" || column.fieldType === "C") && column.decimals !== 2;

export function SmallEntry({ entryName, menuShortName, title, onClose }: { entryName: string; menuShortName: string; title: string; onClose: () => void }) {
  const selection = useStartupSelection();
  const [def, setDef] = useState<EntryDefinition | null>(null);
  const [fatal, setFatal] = useState("");
  const [locked, setLocked] = useState(true);
  const [busy, setBusy] = useState("Loading");
  const [first, setFirst] = useState<EntryOption | null>(null);
  const [controls, setControls] = useState<Record<string, string>>({});
  const [grid, setGrid] = useState<EntryGrid | null>(null);
  const [records, setRecords] = useState<Record<string, string>[]>([]);
  /** Outstanding Allocation: the set-off typed against each bill, by the bill's led_key. */
  const [setoffs, setSetoffs] = useState<Record<string, string>>({});
  const [edited, setEdited] = useState<ReadonlySet<number>>(new Set());
  /** Rows the Delete key removed (Selected_RowDelete): hidden, and deleted by Save. */
  const [deleted, setDeleted] = useState<ReadonlySet<number>>(new Set());
  const [cursor, setCursor] = useState<Cursor>({ row: 0, col: 0 });
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);
  const [message, setMessage] = useState("");
  const [warnings, setWarnings] = useState<readonly string[]>([]);
  const [yearStart, setYearStart] = useState<Date | null>(null);
  const [yearEnd, setYearEnd] = useState<Date | null>(null);
  const periodWarned = useRef(false);
  /** The Log button: shown when the company keeps the special log (setup.logfile = S); logTable is the open Log window. */
  const [logKept, setLogKept] = useState(false);
  const [logTable, setLogTable] = useState<LogTable | null>(null);
  const [who, setWho] = useState({ company: "", user: "" });
  /** A combo cell's open list: where it shows, and a letter that opened it. */
  const [comboAt, setComboAt] = useState<GridComboPlace | null>(null);
  const [comboStart, setComboStart] = useState("");
  const [columnChooser, setColumnChooser] = useState(false);
  const [menu, setMenu] = useState<GridMenuPlace | null>(null);
  /** The pen column's filter: every row, only the rows edited (not yet saved), or only the rows not edited. */
  const [rowFilter, setRowFilter] = useState<RowFilter>("all");
  const [copied, setCopied] = useState<CopiedCell | null>(null);
  /** Type to find: the letters typed so far in the current column (not while editing). */
  const [typed, setTyped] = useState("");
  /** The find landed on a cell holding the typed text somewhere inside it, not at its start. */
  const [typedAnywhere, setTypedAnywhere] = useState(false);
  /** The other end of a row selection (a position in the rows shown), for Excel's Sum / Count / Average. */
  const [selectionEnd, setSelectionEnd] = useState<number | null>(null);
  const dragSelect = useRef(false);
  /**
   * As the master: after an arrow, page or click move, letters search the column; after an edit
   * (and the move Enter or Tab makes from it) they start editing the cell the cursor is on.
   */
  const findMode = useRef(true);
  /**
   * As the master: after Enter or Tab takes a value, the cell the cursor moves to opens for editing
   * at once. The move lands on the next render, so the editor opens from an effect.
   */
  const editOnArrive = useRef(false);
  const screenRef = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** Last Year Outstanding's total line under the grid: it follows the grid's sideways scroll. */
  const footerRow = useRef<HTMLDivElement>(null);
  const gridFocus = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  /**
   * Enter in the header moves on to the next control, as Tab does (the desktop's KeyPreview). The
   * first combo keeps its own Enter (it fills the grid), and a list with nothing chosen yet keeps
   * the Enter that opened it. The control takes its Enter first (a choice, a typed date).
   */
  useEffect(() => {
    const head = headRef.current;
    if (!head) return;
    const enter = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.altKey || event.ctrlKey || event.shiftKey) return;
      const from = event.target;
      if (!(from instanceof HTMLInputElement) || from.closest(".se-first")) return;
      setTimeout(() => {
        if (from.getAttribute("aria-expanded") === "true") return;
        const fields = [...head.querySelectorAll<HTMLInputElement>(".se-field input:not(:disabled)")];
        const next = fields[fields.indexOf(from) + 1];
        if (next) { next.focus(); next.select(); }
      }, 0);
    };
    head.addEventListener("keydown", enter);
    return () => head.removeEventListener("keydown", enter);
  }, []);
  // The cursor starts in the header's first input (Entry Option, else the first combo) when the screen opens and again whenever the grid is
  // cleared (Cancel); it is not taken from a grid the operator is working in.
  const headFree = !locked && !grid;
  useEffect(() => {
    if (!headFree) return;
    const timer = window.setTimeout(() => {
      const first = headRef.current?.querySelector<HTMLInputElement>(".se-field input:not(:disabled)");
      if (first) { first.focus(); first.select(); }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [headFree, def]);
  useAltHotkeys(screenRef);
  // The shared grid library (features/grid): column filters, and the editors' calculator, calendar and date typing.
  const columnFilters = useColumnFilters();
  const { filters, clearAll: clearFilters } = columnFilters;
  const tools = useEditorTools(yearStart, { altCalculator: false });
  useEffect(() => {
    const release = () => { dragSelect.current = false; };
    document.addEventListener("mouseup", release);
    return () => document.removeEventListener("mouseup", release);
  }, []);

  /** The shared message box; the grid takes the keyboard back once it closes. */
  const ask = useCallback((text: string, heading: string, buttons: ("OK" | "Yes" | "No" | "Cancel")[] = ["OK"], defaultButton?: "OK" | "Yes" | "No" | "Cancel") =>
    messageBox.ask(text, heading, buttons, { defaultButton }).then((answer) => { keepGridFocus(gridFocus); return answer; }), []);
  const call = useCallback(<T,>(action: string, payload: Record<string, unknown> = {}) => {
    if (!selection) return Promise.reject(new Error("No company is open"));
    return smallEntryCall<T>(selection, entryName, menuShortName, action, payload);
  }, [selection, entryName, menuShortName]);

  // ---- Small_Entry_Load (and the module password Main_Menu_New asks first)
  useEffect(() => {
    if (!selection) return;
    let cancelled = false;
    smallEntryCall<{ entry: EntryDefinition; warnings: string[]; yearStart: string; yearEnd?: string; logFileSpecial?: boolean; companyName: string; userName: string }>(selection, entryName, menuShortName, "entry")
      .then(async (body) => {
        if (cancelled) return;
        setDef(body.entry);
        setYearStart(new Date(body.yearStart));
        if (body.yearEnd) setYearEnd(new Date(body.yearEnd));
        setLogKept(body.logFileSpecial === true);
        setWho({ company: body.companyName, user: body.userName });
        setWarnings([...body.entry.unsupported, ...body.warnings]);
        // The first combo opens on the entry chosen last time in this entry, this company and user (else its first).
        const remembered = lastFirst(selection, entryName);
        setFirst(body.entry.firstCombo?.options.find((option) => option.value === remembered?.value && option.text === remembered?.text) ?? body.entry.firstCombo?.options[0] ?? null);
        // Production Planing (35) is entered for today only: its Entry Date is today, and cannot be changed.
        setControls(Object.fromEntries(body.entry.controls.map((control) => [control.name, body.entry.entryId === PRODUCTION_PLANING && control.type === "DT" ? formatDesktopDate(new Date()) : control.initial])));
        if (!body.entry.rights.modulePassword) { setLocked(false); return; }
        for (;;) {
          const password = await messageBox.prompt("Enter Password", "Password", { password: true });
          if (cancelled) return;
          if (password === null) { onClose(); return; }
          const check = await smallEntryCall<{ ok: boolean; message: string }>(selection, entryName, menuShortName, "module-password", { password }).catch((error: unknown) => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
          if (cancelled) return;
          if (check.ok) { setLocked(false); return; }
          await messageBox.ask(check.message, "Password");
        }
      })
      .catch((error: unknown) => { if (!cancelled) setFatal(error instanceof Error ? error.message : String(error)); })
      .finally(() => { if (!cancelled) setBusy(""); });
    return () => { cancelled = true; };
  }, [selection, entryName, menuShortName, onClose]);

  // The visible area decides how many rows are drawn.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setViewHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [grid]);

  /** The first combo's accounts: for Outstanding Allocation they follow the Select Option (Sale: debtors, Purchase: creditors, Expense: general). */
  const firstOptions = useMemo(() => def?.firstComboSets?.[controls.cmb_smallentry1 ?? ""] ?? def?.firstCombo?.options ?? [], [def, controls.cmb_smallentry1]);
  useEffect(() => {
    if (!def?.firstComboSets || first === null || firstOptions.some((option) => option.value === first.value && option.text === first.text)) return;
    // The Select Option changed: the account of the other kind is dropped, and the grid with it.
    setFirst(firstOptions[0] ?? null);
    setGrid(null);
  }, [def, first, firstOptions]);
  const state = useCallback(() => ({ firstCombo: first, controls }), [first, controls]);
  /** Similar / Alternate Product (51): a product linked to the main one (Link to Main = Yes) shows in its own colour. */
  const linkedToMain = (record: Readonly<Record<string, string>> | undefined) => def?.entryId === 51 && String(record?.Tick ?? record?.tick ?? "").trim() === "Yes";
  /** The columns as the operator lays them out: order, hidden ones, widths, frozen ones (features/grid/useColumnLayout). */
  const setupColumns = useMemo(() => grid?.columns.filter((column) => column.visible) ?? [], [grid]);
  /** Freeze / Unfreeze on the right-click menu: how many columns are frozen until a new grid is shown (else the setup's). */
  const [frozenChosen, setFrozenChosen] = useState<number | null>(null);
  useEffect(() => { setFrozenChosen(null); }, [grid]);
  const frozen = Math.min(frozenChosen ?? grid?.frozen ?? 0, setupColumns.length);
  const layout = useColumnLayout(setupColumns, frozen, (column) => Math.max(40, column.width));
  const { columns, widthOf } = layout;
  /** Last Year Outstanding: the account's opening from the Opening label the setup fills (Opening : 1234.50 Dr), as a figure and its side. */
  const lyOpening = useMemo(() => {
    const found = /Opening\s*:\s*([\d.,]+)\s*(Dr|Cr)/i.exec(grid?.balance ?? "");
    return found ? { amount: Number(found[1].replace(/,/g, "")) || 0, debit: found[2].toLowerCase() === "dr" } : null;
  }, [grid]);
  /** Last Year Outstanding: the Amount and the Pending Amount of the rows typed, and what is left of the opening to enter bills for. */
  const lyTotals = useMemo(() => {
    if (def?.entryId !== LY_OUTSTANDING_ENTRY || !grid) return null;
    let amount = 0;
    let pending = 0;
    records.forEach((record, at) => { if (!deleted.has(at)) { amount += toDecimal(valueIn(record, "amount") ?? ""); pending += toDecimal(valueIn(record, "pend_amt") ?? ""); } });
    const left = lyOpening ? Math.round((lyOpening.amount - pending) * 100) / 100 : 0;
    return { amount, pending, left };
  }, [def, grid, records, deleted, lyOpening]);
  const licence = def?.licence ?? 0;
  const yearStartText = yearStart ? formatDesktopDate(yearStart) : "";
  // Today is not inside the open accounting year (a last year's books): Production Planing cannot be entered.
  const outsideYear = Boolean(yearStart && yearEnd && (() => { const today = new Date(); today.setHours(0, 0, 0, 0); return today < new Date(yearStart.getFullYear(), yearStart.getMonth(), yearStart.getDate()) || today > new Date(yearEnd.getFullYear(), yearEnd.getMonth(), yearEnd.getDate()); })());
  useEffect(() => {
    if (def?.entryId !== PRODUCTION_PLANING || locked || !outsideYear || periodWarned.current) return;
    periodWarned.current = true;
    void ask(PERIOD_MESSAGE, "Date Validation");
  }, [def?.entryId, locked, outsideYear, ask]);

  // ---- Cmb_FirstCombo_Leave: fill the grid
  const loadGrid = useCallback(async (firstChoice: EntryOption | null) => {
    if (!def || locked) return;
    if (def.entryId === PRODUCTION_PLANING && outsideYear) { await ask(PERIOD_MESSAGE, "Date Validation"); return; }
    for (const control of def.controls) {
      if (control.compulsory && (controls[control.name] ?? "").trim() === "") { await ask(`${control.label} is required`, "Entry Validation"); return; }
    }
    // Location Transfer: the Upto Location may not be the From Location.
    if (def.entryId === 115 && firstChoice && (controls.cmb_smallentry1 ?? "").trim() !== "" && (controls.cmb_smallentry1 ?? "").trim() === firstChoice.text.trim()) {
      await ask("From And Upto Both Location Same Not Allowed....", "Same Location");
      return;
    }
    // A From / Upto date pair: Upto may not be before From.
    const dates = def.controls.filter((control) => control.type === "DT");
    const fromControl = dates.find((control) => /\bfrom\b/i.test(control.label));
    const uptoControl = dates.find((control) => /\b(upto|up to|to)\b/i.test(control.label));
    const fromDate = fromControl ? parseDesktopDate(controls[fromControl.name] ?? "") : null;
    const uptoDate = uptoControl ? parseDesktopDate(controls[uptoControl.name] ?? "") : null;
    // Neither date may be after the account year's end.
    if (yearEnd) {
      const over = [[fromControl, fromDate], [uptoControl, uptoDate]].find(([control, date]) => control && date && (date as Date).getTime() > yearEnd.getTime());
      if (over) {
        const wrong = over[0] as { name: string; label: string };
        await ask(`${wrong.label} can not be more than the account year end ${formatDesktopDate(yearEnd)}`, "Entry Validation");
        // Back from the message, the date that was over is set to the year end.
        setControls((currentControls) => ({ ...currentControls, [wrong.name]: formatDesktopDate(yearEnd) }));
        return;
      }
    }
    if (fromControl && uptoControl && fromDate && uptoDate && uptoDate.getTime() < fromDate.getTime()) {
      await ask(`${uptoControl.label} should be equal or greater than ${fromControl.label}`, "Entry Validation");
      // Back from the message, Upto is set to From.
      setControls((currentControls) => ({ ...currentControls, [uptoControl.name]: currentControls[fromControl.name] ?? "" }));
      return;
    }
    setBusy("Data generation");
    setMessage("");
    try {
      const body = await call<{ grid: EntryGrid & { warnings: string[] } }>("grid", { state: { firstCombo: firstChoice, controls } });
      setWarnings([...def.unsupported, ...body.grid.warnings]);
      if (body.grid.rows.length === 0) {
        await messageBox.ask(`Entry : ${title}\nSelection : ${def.firstCombo?.label ?? ""}\nName : ${firstChoice?.text ?? ""}`, "Entry Not Found", ["OK"], { kind: "info", titleIcon: true, enterHint: true });
        keepGridFocus(gridFocus);
        return;
      }
      // Last Year Outstanding: Sale bills are entered against a debit opening, Purchase and Expense against a credit one.
      if (def.entryId === LY_OUTSTANDING_ENTRY) {
        const found = /Opening\s*:\s*([\d.,]+)\s*(Dr|Cr)/i.exec(body.grid.balance ?? "");
        const sale = (controls.cmb_smallentry1 ?? "").trim().toUpperCase() === "SALE";
        if (!found || !(Number(found[1].replace(/,/g, "")) > 0) || (found[2].toLowerCase() === "dr") !== sale) {
          await ask("No pending Opening to enter bill details", "Entry Validation");
          keepGridFocus(gridFocus);
          return;
        }
      }
      setGrid(body.grid);
      // Last Year Outstanding: each row's Book starts as the Select Option (Sale, Purchase, Expense).
      const bookColumn = def.entryId === LY_OUTSTANDING_ENTRY ? body.grid.columns.find((column) => column.key.toLowerCase() === "book") : undefined;
      const bookDefault = bookColumn?.options?.find((option) => option.text.trim().toUpperCase() === (controls.cmb_smallentry1 ?? "").trim().toUpperCase());
      setRecords(body.grid.rows.map((row) => ({ ...row, ...(bookColumn && bookDefault && (row[bookColumn.key] ?? "").trim() === "" ? { [bookColumn.key]: bookDefault.text, [`${bookColumn.key}__key`]: bookDefault.value } : {}) })));
      setSetoffs({});
      setEdited(new Set());
      setDeleted(new Set());
      setSort(null);
      setFind("");
      clearFilters();
      setTyped("");
      setSelectionEnd(null);
      setCopied(null);
      setScrollTop(0);
      scroller.current?.scrollTo({ top: 0 });
      const firstEditable = body.grid.columns.filter((column) => column.visible).findIndex((column) => column.editable);
      setCursor({ row: 0, col: Math.max(0, firstEditable) });
      // The grid shown, the cursor is on its first editable column of the first row and editing starts there.
      findMode.current = firstEditable < 0;
      editOnArrive.current = firstEditable >= 0;
      Promise.resolve().then(() => gridFocus.current?.focus({ preventScroll: true }));
    } catch (error) {
      await ask(error instanceof Error ? error.message : String(error), "Entry");
    } finally {
      setBusy("");
    }
  }, [def, locked, controls, call, ask, clearFilters, title, yearEnd]);

  // ---- Row rules: what Func_GetPermission reads, and the cells STATUS_AGAINST_FLD or a paired field close
  const permissionSource = useCallback((record: Readonly<Record<string, string>>): PermissionSource => ({
    firstCombo: { text: first?.text ?? "", value: first?.value ?? "", bound: true },
    fieldValue: (name) => valueIn(record, name),
  }), [first]);
  /** C1dg_SmallEntryGrid_BeforeRowColChange's Func_SetPermission, worked out for any row (by record index). */
  const isEditable = useCallback((index: number, column: EntryColumn) => {
    const record = records[index];
    return column.editable && Boolean(record) && !closedByRow(column.setup, column.editable, record[column.key] ?? "", permissionSource(record));
  }, [records, permissionSource]);

  const kindOf = useCallback((column: EntryColumn) => kindOfFieldType(column.fieldType), []);
  /**
   * Filters, search and sort read the values as loaded, as the master's Update grid does, so a
   * row does not jump or vanish while it is being edited.
   */
  const cursorIndex = useRef(-1);
  const sortOrder = useRef<{ sort: { key: string; dir: "asc" | "desc" }; position: Map<number, number> } | null>(null);
  const stored = useCallback((index: number) => grid?.rows[index] ?? records[index] ?? {}, [grid, records]);
  /** Whether a row passes every column filter but `except` (the one whose list is being opened). */
  const passesFilters = useCallback((index: number, except?: string) => rowFilterHolds(rowFilter, edited.has(index)) && Object.entries(filters).every(([key, filter]) => {
    if (key === except) return true;
    const column = grid?.columns.find((candidate) => candidate.key === key);
    // A filter reads what the cell holds now (an entered value is found); the row under the cursor stays while it is edited.
    const raw = records[index]?.[key] ?? "";
    return !column || index === cursorIndex.current || filterHolds(kindOf(column), filter, raw, shownValue(column, raw));
  }), [filters, grid, records, kindOf, rowFilter, edited]);
  const searchHolds = useCallback((index: number) => {
    const needle = find.trim().toLowerCase();
    return needle === "" || columns.some((column) => shownValue(column, records[index]?.[column.key] ?? "").toLowerCase().includes(needle));
  }, [find, columns, records]);

  /** Rows not deleted, in the loaded order. */
  const liveRows = useMemo(() => records.map((_, index) => index).filter((index) => !deleted.has(index)), [records, deleted]);
  // Rows as shown: column filters, then the search over every shown column; a heading click sorts.
  const shownRows = useMemo(() => {
    let indexes = liveRows.filter((index) => passesFilters(index) && searchHolds(index));
    if (sort) {
      // The order is worked out when the heading is clicked and kept while values are edited; a click on the heading sorts again.
      if (sortOrder.current?.sort !== sort) {
        const column = columns.find((candidate) => candidate.key === sort.key);
        const kind = column ? kindOf(column) : "text";
        const value = (index: number) => records[index]?.[sort.key] ?? "";
        const order = [...liveRows].sort((a, b) => {
          const diff = kind === "number" ? (Number(value(a).replace(/,/g, "") || 0) - Number(value(b).replace(/,/g, "") || 0))
            : kind === "date" ? (parseDesktopDate(value(a))?.getTime() ?? 0) - (parseDesktopDate(value(b))?.getTime() ?? 0)
            : value(a).localeCompare(value(b), undefined, { numeric: true, sensitivity: "base" });
          return sort.dir === "asc" ? diff : -diff;
        });
        sortOrder.current = { sort, position: new Map(order.map((index, at) => [index, at])) };
      }
      const position = sortOrder.current.position;
      indexes = [...indexes].sort((a, b) => (position.get(a) ?? Number.MAX_SAFE_INTEGER) - (position.get(b) ?? Number.MAX_SAFE_INTEGER));
    }
    return indexes;
  }, [liveRows, columns, sort, passesFilters, searchHolds, kindOf, records]);
  cursorIndex.current = shownRows[cursor.row] ?? -1;

  /** A column's distinct values as shown, for its filter list (after the other filters and the search). */
  const valuesOf = (column: EntryColumn) => sortedDistinct(liveRows.filter((index) => passesFilters(index, column.key) && searchHolds(index)).map((index) => shownValue(column, records[index]?.[column.key] ?? "")));
  const filtering = Object.keys(filters).length > 0 || find.trim() !== "" || sort !== null || rowFilter !== "all";

  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 10);
  const endIndex = Math.min(shownRows.length, Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + 10);
  const unsaved = edited.size > 0 || editing || Object.values(setoffs).some((value) => value.trim() !== "");
  /** Whether the cell at a position in the rows shown is open for editing on its row. */
  const editableAt = useCallback((position: number, column: EntryColumn | undefined) => Boolean(column) && shownRows[position] !== undefined && isEditable(shownRows[position], column!), [shownRows, isEditable]);
  const captionOf = useCallback((name: string) => grid?.columns.find((column) => column.key.toLowerCase() === name.toLowerCase())?.caption ?? name, [grid]);

  /** Keeps the cursor's cell in view, below the heading and clear of the row marker and the frozen columns. */
  const reveal = useCallback((row: number, col: number) => {
    const element = scroller.current;
    if (!element) return;
    const top = (row + 1) * ROW_HEIGHT;
    if (top < element.scrollTop + ROW_HEIGHT) element.scrollTop = top - ROW_HEIGHT;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    revealColumn(element, columns, widthOf, col, frozen, ROW_MARKER_WIDTH);
  }, [columns, widthOf, frozen]);

  const moveTo = useCallback((row: number, col: number) => {
    const next = { row: Math.max(0, Math.min(shownRows.length - 1, row)), col: Math.max(0, Math.min(columns.length - 1, col)) };
    setCursor(next);
    setMessage("");
    reveal(next.row, next.col);
    keepGridFocus(gridFocus);
  }, [shownRows.length, columns.length, reveal]);

  /** A row keeps its changed mark only while it differs from what was loaded (a value typed back clears it), or is deleted. */
  const settleEdited = useCallback((index: number, next: Readonly<Record<string, string>>) => {
    const changed = deleted.has(index) || rowChanged(columns, next, grid?.rows[index], sameValue);
    setEdited((current) => { const copy = new Set(current); if (changed) copy.add(index); else copy.delete(index); return copy; });
  }, [columns, grid, deleted]);

  /** Ctrl+Z, as the master's Restore Cell Value: the cell goes back to the value it was loaded with. */
  const restoreCell = (position: number, column: EntryColumn) => {
    const index = shownRows[position];
    const loaded = grid?.rows[index];
    if (index === undefined || !loaded || !isEditable(index, column)) return;
    const next = { ...records[index], [column.key]: loaded[column.key] ?? "" };
    delete next[`${column.key}__key`];
    setRecords((current) => current.map((record, at) => (at === index ? next : record)));
    settleEdited(index, next);
  };

  /**
   * Ticks or unticks a tick-box cell (a boolean column), then applies the entry's tick rules
   * (query_condition GV, Small_Entry AfterEdit): ticking fills the linked column from a header
   * control, unticking empties it when the rule says sys.false.blank.
   */
  const toggleTick = useCallback((index: number, column: EntryColumn) => {
    const record = records[index];
    if (!record || !isEditable(index, column)) return;
    const ticked = (record[column.key] ?? "").trim().toLowerCase() !== "true";
    let next: Record<string, string> = { ...record, [column.key]: ticked ? "True" : "False" };
    for (const rule of grid?.tickRules ?? []) {
      if (rule.field.toLowerCase() !== column.key.toLowerCase()) continue;
      const target = Object.keys(next).find((key) => key.toLowerCase() === rule.target.toLowerCase());
      if (!target) continue;
      if (ticked) next = { ...next, [target]: controls[rule.control] ?? "" };
      else if (rule.untickBlank) next = { ...next, [target]: "" };
    }
    setRecords((rows) => rows.map((row, at) => (at === index ? next : row)));
    settleEdited(index, next);
  }, [records, isEditable, grid, controls, settleEdited]);

  /** C1dg_SmallEntryGrid_KeyPressEdit's checks for one key, against the column's setup (features/grid/rules keyPress). */
  const keyContext = (column: EntryColumn, record: Readonly<Record<string, string>> | undefined, editorText: string, remainingText?: string) =>
    ({ setup: column.setup, masterGrid: false, programId: 0, licence, cellValue: record?.[column.key] ?? "", editorText, remainingText, yearStart: yearStartText });
  /** The editor may change to `next`: the number form (cells.ts) and the setup's typing rules. */
  const mayType = (column: EntryColumn, before: string, next: string) => typingAllowed(column, next) && setupAllows(column.setup, before, next);

  const startEdit = useCallback((initial?: string) => {
    const column = columns[cursor.col];
    const index = shownRows[cursor.row];
    const record = records[index];
    if (!column || !record || !isEditable(index, column)) return;
    // A tick box has no editor: Enter, F2 or Space ticks or unticks it.
    if (column.boolean) { toggleTick(index, column); return; }
    const value = record[column.key] ?? "";
    const number = Number(value.replace(/,/g, "") || 0);
    // As the master: a number editor opens blank on a zero, so the figure is typed afresh, and
    // otherwise with the column's decimal places (the database keeps four).
    const shown = !isNumberColumn(column) ? value : number === 0 ? "" : Number.isFinite(number) ? number.toFixed(column.fieldType === "I" ? 0 : Math.max(0, Math.min(4, column.decimals))) : value;
    // StartEdit's Dg_DefaultValue: a blank cell whose column defaults to a header control (defa_fixvalue,
    // Bank Statement's Reco. Date from dtp_date3) opens holding that control's value.
    const defaultFrom = toText(column.setup.defa_fixvalue).trim().toLowerCase();
    const headerDefault = value.trim() === "" && defaultFrom !== "" ? controls[defaultFrom] : undefined;
    setEditText(initial ?? headerDefault ?? shown);
    findMode.current = false;
    setTyped("");
    setSelectionEnd(null);
    // A combo cell (a list column) opens its list under the cell, as the master's do.
    setComboAt(column.options ? comboPlace(activeScope().querySelector(`.mp-grid [data-cell="${cursor.row}:${CSS.escape(column.key)}"]`), (listFor(column, record, columns) ?? column.options).map((option) => option.text)) : null);
    if (column.options) setEditText(value);
    // A time cell opens with the whole time selected, so typing starts again from the hours (A or P alone changes only AM / PM);
    // a first key typed on the cell goes through the time mask.
    if (column.addon && column.key.toLowerCase().startsWith("input_") && isTimeCaption(column.caption)) {
      if (initial !== undefined) setEditText(timeTyping("", initial) ?? "");
      else setTimeout(() => activeScope().querySelector<HTMLInputElement>(".mp-editor")?.select(), 0);
    }
    setEditing(true);
  }, [columns, cursor, records, shownRows, isEditable, controls, toggleTick]);

  useEffect(() => {
    if (!editOnArrive.current || editing) return;
    editOnArrive.current = false;
    if (columns[cursor.col] && shownRows[cursor.row] !== undefined && isEditable(shownRows[cursor.row], columns[cursor.col])) Promise.resolve().then(() => startEdit());
  }, [cursor, editing, columns, shownRows, isEditable, startEdit]);

  /** C1dg_SmallEntryGrid_ValidateEdit + AfterEdit: check the value, mark the row edited. */
  const commit = useCallback(async (typedText?: string): Promise<boolean> => {
    const column = columns[cursor.col];
    const index = shownRows[cursor.row];
    if (!column || index === undefined) { setEditing(false); return true; }
    const record = records[index];
    const entered = typedText ?? editText;
    const current = record[column.key] ?? "";
    // Payment Manual Allot: once a party is chosen on the row, its Amount is compulsory and must be more than 0 (also when the cell is only passed through).
    if (def?.entryId === 46 && column.key.toLowerCase() === "allot_amount" && ((Number(record.name__key) || Number(valueIn(record, "code"))) > 0) && !(toDecimal(entered) > 0)) {
      await ask("Amount is compulsory, enter an amount greater than 0", "Entry Validation");
      return false;
    }
    // Passing through a field without changing it leaves it exactly as it was (no case change, no "changed" mark).
    if (entered === current || (entered === "" && zeroAsBlank(column.setup, Boolean(column.options), current) === "")) {
      setEditing(false);
      gridFocus.current?.focus({ preventScroll: true });
      return true;
    }
    // A combo cell takes only an entry of its list (or nothing); the entry's key goes with the text for saving.
    const option = listFor(column, record, columns)?.find((candidate) => candidate.text === entered);
    if (column.options && entered.trim() !== "" && !option) { await ask(`Choose ${column.caption} from its list`, "Entry Validation"); return false; }
    // Entry Approved, ValidateEdit: an order of a party over its credit days or limit is not approved.
    if (def?.entryId === ENTRY_APPROVED && (first?.text ?? "").trim() === LOCKED_BOOK && column.key.toLowerCase() === "ent_approve" && entered === "Yes" && isLocked(record)) {
      await ask(PARTY_STOP_MESSAGE, "Party Stop Message");
      setEditing(false);
      gridFocus.current?.focus({ preventScroll: true });
      return false;
    }
    // A letter in the case value_allowed permits; trailing blanks off a field that takes no space.
    let text = column.options ? entered : fitCase(column.setup, dropPadding(column.setup, entered), 0);
    // Dates take the master's short forms (2309, 23sep, 0109+5) and are kept dd/MMM/yyyy.
    if (column.fieldType === "D" && text.trim() !== "") {
      const date = tools.typedDate(text, current);
      if (!date) { await ask(`"${text}" is not a date. Type it as 2309, 23sep, 23/09/2026, or 0109+5 for five days on.`, "Invalid Date"); return false; }
      text = formatDesktopDate(date);
      // Bank Statement: the bank clears an entry on or after its date, within 90 days (Small_Entry AfterEdit).
      if (def?.entryId === BANK_RECO && column.key.toLowerCase() === "reco_date") {
        const problem = recoDateProblem(valueIn(record, "doc_date") ?? "", text);
        if (problem !== "") { await ask(problem, "Bank Reconcilation Message"); return false; }
      }
    }
    // An addon input captioned Time (End Time) takes a time of day, kept as HH:mm.
    if (column.addon && column.key.toLowerCase().startsWith("input_") && isTimeCaption(column.caption)) {
      const time = normalizeTime(text);
      if (time === null) { await ask(TIME_MESSAGE, "Entry Validation"); return false; }
      text = time;
    }
    // ValidateEdit's setup checks: must contain, allowed characters, contact numbers, compulsory, lengths, range.
    const checked = validate({
      setup: column.setup, masterGrid: false, programId: 0, licence, coGstReq: false, label: column.caption,
      fieldValue: (name) => valueIn(record, name) ?? "",
      captionOf,
      columnValues: (name) => records.map((candidate) => valueIn(candidate, name) ?? ""),
      rowIndex: index + 1,
    }, text);
    if (!checked.ok) { await ask(checked.message ?? "", checked.title ?? "Entry Validation"); return false; }
    const partner = toText(column.setup.value_diff_than);
    if (partner !== "" && text.trim() !== "" && (valueIn(record, partner) ?? "").trim() !== "") { await ask(pairedMessage(column.caption, captionOf(partner)), "Only One Allowed"); return false; }
    if (text !== "" && toText(column.setup.duplichk_fldname1) !== "") {
      const withText = records.map((candidate, at) => (at === index ? { ...candidate, [column.key]: text } : candidate));
      if (duplicateInGrid(withText, index, text, column.setup)) { await ask("Duplicate Entry Found...", "Warning"); return false; }
    }
    // A list column holds its entry's text (chosen from the list above), whatever the column's field type says: no number check.
    const outcome: CellCommit = column.options ? { ok: true, value: text } : commitCell(column, text);
    if (!outcome.ok) { await ask(outcome.message, "Entry Validation"); return false; }
    // AfterEdit's style_case; a list keeps its entry's text as the list has it.
    const value = column.options || isNumberColumn(column) ? outcome.value : styleCase(column.setup, outcome.value, licence);
    let next = { ...record, [column.key]: value, ...(column.options ? { [`${column.key}__key`]: option?.value ?? "" } : {}) };
    // A new Book: a Series chosen for the old one that is not among the new Book's goes blank.
    if (column.key.toLowerCase() === "book") {
      const series = columns.find((candidate) => candidate.key.toLowerCase() === "doc_series" && candidate.options !== undefined && columns.some((other) => other.options?.some((item) => item.series !== undefined)));
      if (series && (next[series.key] ?? "") !== "" && !(listFor(series, next, columns) ?? []).some((item) => item.text === next[series.key])) next = { ...next, [series.key]: "", [`${series.key}__key`]: "" };
    }
    // Last Year Outstanding: a bill is dated before the year starts; its Pending Amount is not more than its Amount, and all of them are not more than the opening.
    if (def?.entryId === LY_OUTSTANDING_ENTRY) {
      const key = column.key.toLowerCase();
      if (key === "doc_date" && value.trim() !== "" && yearStart) {
        const date = parseDesktopDate(value);
        if (date && date.getTime() >= yearStart.getTime()) {
          await ask(`Date should be before the year start ${formatDesktopDate(yearStart)} (up to ${formatDesktopDate(new Date(yearStart.getTime() - 86400000))})`, "Entry Validation");
          return false;
        }
      }
      if ((key === "pend_amt" || key === "amount") && toDecimal(valueIn(next, "pend_amt") ?? "") > toDecimal(valueIn(next, "amount") ?? "")) {
        await ask("Pending Amount can not be greater than Amount", "Entry Validation");
        return false;
      }
      if (key === "pend_amt" && lyOpening) {
        const total = records.reduce((sum, other, at) => (at === index || deleted.has(at) ? sum : sum + toDecimal(valueIn(other, "pend_amt") ?? "")), 0) + toDecimal(value);
        if (total > lyOpening.amount + 0.005) {
          await ask(`Total of Pending Amount (${total.toFixed(2)}) can not be greater than Opening Balance ${lyOpening.amount.toFixed(2)} ${lyOpening.debit ? "Dr" : "Cr"}`, "Entry Validation");
          return false;
        }
      }
    }
    // Payment Allotment (entry 38): the Set Off cannot be more than the bill's Amount; the cell stays open to change it.
    if (def?.entryId === 38 && column.key.toLowerCase() === "form_amt" && toDecimal(value) > toDecimal(valueIn(next, "amount") ?? "")) {
      await ask("Set Off Amount can not be greater than Amount", "Entry Validation");
      return false;
    }
    // Challan/Order Close (entry 31): the Setoff is 0 or exactly what completes the order (Bill Qty + Setoff = Order); no other figure.
    if (def?.entryId === 31 && column.key.toLowerCase() === "setof_qty") {
      const figure = (name: string) => Math.round((toDecimal(valueIn(next, name) ?? "") || 0) * 1e4) / 1e4;
      const setoff = Math.round((toDecimal(value) || 0) * 1e4) / 1e4;
      const balance = Math.round((figure("quantity") - figure("ag_qty")) * 1e4) / 1e4;
      if (setoff !== 0 && setoff !== balance) {
        // The cell reopens with the figure the row was loaded with, or the allowed quantity when it had none.
        const loaded = toDecimal(grid?.rows[index]?.[column.key] ?? "") || 0;
        setEditText(String(loaded !== 0 ? loaded : balance));
        await ask(`Setoff must be 0 or ${balance} (Bill Qty + Setoff = Order)`, "Entry Validation");
        setTimeout(() => activeScope().querySelector<HTMLInputElement>(".mp-editor")?.select(), 0);
        return false;
      }
    }
    // Payment Manual Allot (entry 46): choosing the account shows its closing balance, and Dr when it is positive, Cr when negative (read-only columns).
    if (def?.entryId === 46 && column.key.toLowerCase() === "name" && selection && columns.some((candidate) => candidate.key.toLowerCase() === "closing_bal")) {
      const code = Number(option?.value ?? 0) || 0;
      const closing = code > 0 ? (await call<{ closing: number }>("closing", { code })).closing : 0;
      // One row for a party: the same party in another row is refused, naming that row.
      const twin = code > 0 ? records.findIndex((other, at) => at !== index && !deleted.has(at) && (Number(other.name__key) || Number(valueIn(other, "code"))) === code) : -1;
      if (twin >= 0) {
        await ask(`Duplicate party, already enter at row ${shownRows.indexOf(twin) + 1 || twin + 1}`, "Duplicate Entry");
        return false;
      }
      // A payment is allotted only to a party we owe: a Dr (or nil) balance is an advance to the supplier, so another name must be chosen.
      if (code > 0 && closing >= 0) {
        await ask("No pending balance for selected party", "Entry Validation");
        return false;
      }
      next = { ...next, [valueKeyOf(next, "closing_bal")]: code > 0 ? Math.abs(closing).toFixed(2) : "", [valueKeyOf(next, "dr_cr")]: code > 0 ? (closing >= 0 ? "Dr" : "Cr") : "" };
    }
    // Payment Manual Allot: the Amount cannot be more than the account's closing balance (as shown, without Dr / Cr); the cell stays open to change it.
    if (def?.entryId === 46 && column.key.toLowerCase() === "allot_amount" && toDecimal(value) > toDecimal(valueIn(next, "closing_bal") ?? "")) {
      // As on the desktop, the closing balance is put into the Amount, which stays open to be changed.
      setEditText(valueIn(next, "closing_bal") ?? "");
      await ask("Amount can not be greater than Closing Balance", "Entry Validation");
      setTimeout(() => activeScope().querySelector<HTMLInputElement>(".mp-editor")?.select(), 0);
      return false;
    }
    // Production Planing (Small_Entry AfterEdit, entry 35): Planing = Cartoon x Std Pack, Amount = Planing x Rate, and the job card numbers follow the planned rows.
    const renumbered = new Map<number, string>();
    if (def?.entryId === PRODUCTION_PLANING && ["cartoon", "planing"].includes(column.key.toLowerCase())) {
      const figure = (name: string) => Number((valueIn(next, name) ?? "").replace(/,/g, "")) || 0;
      const money = (amount: number) => String(Math.round(amount * 100) / 100);
      const put = (name: string, amount: string) => { next = { ...next, [valueKeyOf(next, name)]: amount }; };
      if (column.key.toLowerCase() === "cartoon") put("planing", figure("cartoon") > 0 ? money(figure("cartoon") * figure("std_pack")) : "");
      put("stock_qty", figure("planing") > 0 ? money(figure("planing") * figure("pl_srate")) : "");
      // A planned row is packed today unless another date is typed; a row planned no more loses the date it was given.
      const today = formatDesktopDate(new Date());
      const packing = (valueIn(next, "packing_date") ?? "").trim();
      if (figure("planing") > 0 && packing === "") put("packing_date", today);
      else if (!(figure("planing") > 0) && packing === today) put("packing_date", "");
      // Every row with a Planing takes a job card in turn, from the number after the year's highest saved one, down the grid; a row with none has no job card.
      // A plan already saved (it has its key) keeps its own number.
      let given = (await call<{ next: number }>("job-card")).next;
      records.map((row, at) => (at === index ? next : row)).forEach((row, at) => {
        if (deleted.has(at) || (Number((valueIn(row, "prod_plan_key") ?? "").replace(/,/g, "")) || 0) > 0) return;
        const card = (Number((valueIn(row, "planing") ?? "").replace(/,/g, "")) || 0) > 0 ? String(given++) : "";
        if (at === index) next = { ...next, [valueKeyOf(next, "job_card_no")]: card };
        else if ((valueIn(row, "job_card_no") ?? "") !== card) renumbered.set(at, card);
      });
    }
    // Order Allotment (Small_Entry AfterEdit, entry 39): Cartoon is only a helper, the saved figure is Allot Qty = Packing x Cartoon + Loose, and the balance stock follows it.
    let allotMessage = "";
    if (def?.entryId === 39 && ["bundle", "allot_qty"].includes(column.key.toLowerCase())) {
      const figure = (name: string) => Number((valueIn(next, name) ?? "").replace(/,/g, "")) || 0;
      const put = (name: string, amount: number | string) => { next = { ...next, [valueKeyOf(next, name)]: String(amount) }; };
      // The fill is held to the smaller of the pending quantity and the balance stock, with no message; the operator may still change it.
      if (column.key.toLowerCase() === "bundle" && figure("bundle") > 0) {
        const wanted = Math.round(figure("pack_qty") * figure("bundle")) + figure("loose_qty");
        const stock = (valueIn(next, "bal_stock") ?? "").trim() === "" ? figure("clsg_pcs") : figure("bal_stock");
        put("allot_qty", Math.max(0, Math.min(wanted, figure("pend_qty"), stock)));
      }
      // Entering Cartoon only fills Allot Qty, which the operator may still change. The checks run when Allot Qty itself is entered (the desktop's AfterEdit): not below zero, not above the pending quantity, not above the balance stock; the figure is put back to the limit.
      const allot = column.key.toLowerCase() === "allot_qty" ? figure("allot_qty") : 0;
      if (allot < 0) { allotMessage = "Pl. Enter Quantity Greater than Zero..."; put("allot_qty", 0); }
      else if (allot > figure("pend_qty")) {
        allotMessage = "Pl. Enter Quantity Less than Pending Qty...";
        if (figure("clsg_pcs") >= 0) { put("allot_qty", figure("pend_qty")); put("bal_stock", figure("clsg_pcs") - figure("pend_qty")); } else put("allot_qty", 0);
      } else if (allot > 0 && allot > figure("clsg_pcs")) {
        if (figure("bal_stock") < 0) { allotMessage = "Balance Stock is Lessthen Zero... So entry not valid..."; put("allot_qty", ""); }
        else if (allot > figure("bal_stock")) { allotMessage = "Pl. Enter Quantity Less than Balance Stock Qty..."; put("allot_qty", figure("bal_stock")); }
      }
    }
    // Location Transfer (entry 115, Small_Entry AfterEdit): Cartoon fills Quantity with the product's packing x Cartoon, and Loose adds to the Quantity.
    if (def?.entryId === 115 && ["bundle", "loose_qty"].includes(column.key.toLowerCase())) {
      const figure = (name: string) => Number((valueIn(next, name) ?? "").replace(/,/g, "")) || 0;
      if (figure("bundle") > 0 || figure("loose_qty") > 0) {
        if (column.key.toLowerCase() === "bundle" && figure("bundle") > 0) {
          const found = await call<{ pack: { key: number; basePack: number } | null }>("pack", { description: valueIn(next, "prod_desc") ?? "" });
          if (found.pack) next = { ...next, [valueKeyOf(next, "Quantity")]: String(Math.round(found.pack.basePack * figure("bundle"))) };
        }
        if (column.key.toLowerCase() === "loose_qty" && figure("loose_qty") > 0) next = { ...next, [valueKeyOf(next, "Quantity")]: String(figure("Quantity") + figure("loose_qty")) };
      }
    }
    // Stock Hold (entry 116, Small_Entry AfterEdit): Cartoon fills Hold Qty with the packing x Cartoon, and Loose adds to the Hold Qty.
    if (def?.entryId === 116 && ["bundle", "loose_qty"].includes(column.key.toLowerCase())) {
      const figure = (name: string) => Number((valueIn(next, name) ?? "").replace(/,/g, "")) || 0;
      if (figure("bundle") > 0 || figure("loose_qty") > 0) {
        if (column.key.toLowerCase() === "bundle" && figure("bundle") > 0) next = { ...next, [valueKeyOf(next, "Hold_Qty")]: String(Math.round(figure("base_pack") * figure("bundle"))) };
        if (column.key.toLowerCase() === "loose_qty" && figure("loose_qty") > 0) next = { ...next, [valueKeyOf(next, "Hold_Qty")]: String(figure("Hold_Qty") + figure("loose_qty")) };
      }
    }
    setRecords((rows) => rows.map((row, at) => (at === index ? next : renumbered.has(at) ? { ...row, [valueKeyOf(row, "job_card_no")]: renumbered.get(at)! } : row)));
    settleEdited(index, next);
    // A refused Allot Qty stays open for editing in that same cell, showing the figure it was put back to.
    if (allotMessage !== "") {
      setEditText(valueIn(next, column.key) ?? "");
      await ask(allotMessage, "Entry Validation");
      setTimeout(() => activeScope().querySelector<HTMLInputElement>(".mp-editor")?.select(), 0);
      return false;
    }
    setEditing(false);
    gridFocus.current?.focus({ preventScroll: true });
    return true;
  }, [columns, cursor, shownRows, editText, ask, records, tools, settleEdited, licence, captionOf, def?.entryId, first?.text, call, selection]);

  const nextEditable = useCallback((from: number, step: 1 | -1) => {
    for (let col = from + step; col >= 0 && col < columns.length; col += step) if (editableAt(cursor.row, columns[col])) return col;
    return -1;
  }, [columns, cursor.row, editableAt]);

  /**
   * Where Enter goes, as on the master: the next open column on this row, else the first open one on
   * the rows below (Entry Approved has one open column, so Enter goes down it row by row). Each
   * row's own rules decide what is open; at most three rows are looked at.
   */
  const nextEntry = useCallback((row: number, col: number): Cursor | null =>
    nextOpenCell((at, c) => editableAt(at, columns[c]), row, col, shownRows.length, columns.length), [shownRows.length, columns, editableAt]);

  const finishCombo = async (text: string, step: 0 | 1 | -1) => {
    setEditText(text);
    if (!(await commit(text))) return;
    setComboStart("");
    if (step === 0) return;
    const next = step === 1 ? nextEntry(cursor.row, cursor.col) : (() => { const col = nextEditable(cursor.col, step); return col >= 0 ? { row: cursor.row, col } : null; })();
    if (next) { editOnArrive.current = true; moveTo(next.row, next.col); }
  };

  /** F6 (the row's values of the cell's kind) and F8 (the previous column's value): features/grid/RowPick, with this screen's own checks. */
  const rowPicker = useRowPick<EntryColumn>({
    columns,
    // A type I column holding a name (the Item column) is text to the pick, so its name can be copied to a text cell.
    kindOf: (column) => (column.fieldType === "I" && !/^[-+]?[\d,.]*$/.test((records[shownRows[cursor.row]]?.[column.key] ?? "").trim()) ? "text" : pickKindOf(column.fieldType)),
    valueOf: (column) => shownValue(column, records[shownRows[cursor.row]]?.[column.key] ?? ""),
    cellOf: (column) => activeScope().querySelector(`.mp-grid [data-cell="${cursor.row}:${CSS.escape(column.key)}"]`),
    pickable: (column) => !column.options && !column.boolean,
    editing,
    commit: (value) => commit(value),
    startEdit: () => startEdit(),
    afterFill: () => {
      const next = nextEntry(cursor.row, cursor.col);
      if (next) { editOnArrive.current = true; moveTo(next.row, next.col); } else keepGridFocus(gridFocus);
    },
    setMessage,
  });

  const editorKeys = async (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const column = columns[cursor.col];
    if (column && tools.keys(event, editorKindOf(column.fieldType), editText, setEditText, numberRules(column.setup), false, undefined, true)) return;
    if (column && rowPicker.keys(event, column)) return;
    // Esc undoes what was typed: the cell keeps the value it had before editing began.
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setEditing(false); gridFocus.current?.focus({ preventScroll: true }); return; }
    // ← / → at the edge of the text (or with all of it selected) go on to the previous / next open column of the row.
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      const input = event.currentTarget;
      const left = event.key === "ArrowLeft";
      const all = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      const edge = input.selectionStart === input.selectionEnd && input.selectionStart === (left ? 0 : input.value.length);
      if (all || edge) {
        event.preventDefault();
        if (!(await commit())) return;
        const col = nextEditable(cursor.col, left ? -1 : 1);
        if (col >= 0) { editOnArrive.current = true; moveTo(cursor.row, col); }
        return;
      }
    }
    if (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Tab") {
      event.preventDefault();
      if (!(await commit())) return;
      if (event.key === "Tab") {
        const col = nextEditable(cursor.col, event.shiftKey ? -1 : 1);
        editOnArrive.current = true;
        if (col >= 0) moveTo(cursor.row, col); else moveTo(cursor.row + (event.shiftKey ? -1 : 1), event.shiftKey ? columns.length - 1 : Math.max(0, columns.findIndex((candidate) => candidate.editable)));
      } else if (event.key === "Enter") {
        // Enter goes across the row's open columns (Opening, then Rate), then to the next row's first.
        const next = nextEntry(cursor.row, cursor.col);
        if (next) { editOnArrive.current = true; moveTo(next.row, next.col); }
      } else { findMode.current = true; moveTo(cursor.row + (event.key === "ArrowUp" ? -1 : 1), cursor.col); }
      return;
    }
    if (!column) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      // Ctrl+Z: the value as it was loaded.
      event.preventDefault();
      setEditText(grid?.rows[shownRows[cursor.row]]?.[column.key] ?? "");
      return;
    }
    // KeyPressEdit for each typed key: allow_space, value_allowed / value_notallowed, numbers only.
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && !column.options) {
      const input = event.currentTarget;
      const key = fitCase(column.setup, event.key, 0);
      const outcome = keyPress(keyContext(column, records[shownRows[cursor.row]], editText, remainingAfterKey(input)), key);
      if (outcome.refused) event.preventDefault();
      else if (key !== event.key) {
        event.preventDefault();
        typeAtCaret(input, key, (after) => { if (mayType(column, editText, after)) setEditText(after); });
      }
      if (outcome.message) await ask(outcome.message, "Typed Character not allowed");
      if (outcome.replaceWith !== undefined) setEditText(outcome.replaceWith);
    }
  };

  /** A cell's text as the grid shows it, by its position in the rows shown. */
  const shownAt = (position: number, column: EntryColumn) => shownValue(column, records[shownRows[position]]?.[column.key] ?? "");
  /** Type to find (features/grid/typeFind) in a column of the rows as shown, from the cursor's row. */
  const typeFind = useTypeFind();
  const findKindOf = (column: EntryColumn): FindKind => findKindOfType(column.fieldType);
  const findIn = (search: string, column: EntryColumn) => typeFind(column.key, findKindOf(column), shownRows, records, shownRows.length, (position) => shownAt(position, column), search, cursor.row);

  /** The selected positions (cursor row to selectionEnd) in the order the grid shows them. */
  const selectedPositions = () => {
    const from = Math.min(cursor.row, selectionEnd ?? cursor.row);
    const to = Math.max(cursor.row, selectionEnd ?? cursor.row);
    const positions: number[] = [];
    for (let position = from; position <= to && position < shownRows.length; position += 1) positions.push(position);
    return positions;
  };

  /** Right-click Copy Column: every row shown of the cursor's column to the clipboard (with its heading or not), for Excel, Word or Notepad. */
  const copyColumn = async (withHeader: boolean) => {
    const column = columns[cursor.col];
    if (!column) return;
    const values = shownRows.map((_, position) => shownAt(position, column));
    await navigator.clipboard?.writeText(columnText(column.caption.replace(/^\* /, ""), values, withHeader)).catch(() => undefined);
    setMessage(`${values.length} rows of ${column.caption.replace(/^\* /, "")} copied`);
  };
  /** Right-click Copy Selection: the selected rows of the cursor's column only (not the whole column). */
  const copySelection = async () => {
    const column = columns[cursor.col];
    if (!column) return;
    const values = selectedPositions().map((position) => shownAt(position, column));
    await navigator.clipboard?.writeText(values.join("\n")).catch(() => undefined);
    setMessage(`${values.length} selected row${values.length === 1 ? "" : "s"} of ${column.caption.replace(/^\* /, "")} copied`);
  };

  // ---- MnuCopy / MnuPaste (features/grid/clipboard)
  const copyCell = async () => {
    const column = columns[cursor.col];
    const record = records[shownRows[cursor.row]];
    if (!column || !record) return;
    const value = record[column.key] ?? "";
    await navigator.clipboard?.writeText(value).catch(() => undefined);
    const outcome = copyOf(value, column.setup, column.options);
    if (!outcome.ok) { await ask(outcome.message, "Warning"); setCopied(null); return; }
    setCopied(outcome.copied);
  };
  const pasteCell = async () => {
    const column = columns[cursor.col];
    if (!copied || !column) return;
    const positions = selectedPositions();
    const fromIndex = shownRows[positions[0] ?? cursor.row];
    const record = records[fromIndex];
    if (!record) return;
    const status = toText(column.setup.status_against_fld);
    const disabled = status !== "" && toText(column.setup.enable_for) !== "" && getPermission(permissionSource(record), "E", status, column.setup.enable_for.trim(), false, false).toUpperCase().includes("D");
    const outcome = pasteValue(copied, { caption: column.caption, setup: column.setup, options: column.options }, { editable: isEditable(fromIndex, column), disabled }, { parse: (text) => tools.typedDate(text, ""), write: (_text, date) => formatDesktopDate(date) });
    if (!outcome.ok) { await ask(outcome.message, "Invalid Paste Selection"); return; }
    let value = outcome.value;
    if (isNumberColumn(column)) {
      const number = commitCell(column, value);
      if (!number.ok) { await ask(number.message, "Invalid Paste Selection"); return; }
      value = number.value;
    }
    const key = column.options ? (column.options.find((option) => option.text === value)?.value ?? copied.addonId) : "";
    // Every selected row takes the value, except one its row rules close for this column.
    let pasted = 0;
    const changed = new Map<number, Record<string, string>>();
    for (const position of positions) {
      const index = shownRows[position];
      if (index === undefined || !isEditable(index, column)) continue;
      changed.set(index, { ...records[index], [column.key]: value, ...(column.options ? { [`${column.key}__key`]: key } : {}) });
      pasted += 1;
    }
    setRecords((rows) => rows.map((row, at) => changed.get(at) ?? row));
    for (const [index, next] of changed) settleEdited(index, next);
    setMessage(pastedMessage(value, pasted, column.caption));
  };

  // ---- Selected_RowDelete: the Delete key, in the entries that allow it
  const deleteSelected = async (scope: "row" | "selection") => {
    if (!def?.canDelete || shownRows.length === 0) return;
    if ((await ask("Do you Want to delete selected rows?", "Confirmation", ["Yes", "No"], "No")) !== "Yes") return;
    const positions = scope === "row" ? [cursor.row] : selectedPositions();
    if (def.entryId === 75 && positions.length !== liveRows.length) { await ask("Please Select All Rows", "Entry Validation"); return; }
    const indexes = positions.map((position) => shownRows[position]).filter((index) => index !== undefined);
    setDeleted((current) => new Set([...current, ...indexes]));
    setEdited((current) => new Set([...current, ...indexes]));
    setSelectionEnd(null);
    setCursor((current) => ({ row: Math.max(0, Math.min(current.row, shownRows.length - indexes.length - 1)), col: current.col }));
  };

  /** F3 and Enter in the search box: the next cell holding what was searched. */
  const findNext = () => {
    const positions = shownRows.map((_, position) => position);
    const hit = findNextCell(positions, cursor.row, columns, (position, column) => shownAt(position, column), find);
    if (hit) moveTo(hit.row, columns.indexOf(hit.column));
  };

  /** Opens the combo list of the cell at the cursor (F4, Alt+↓, the chevron, a letter). */
  const openCombo = (letter = "") => {
    setComboStart(letter);
    startEdit();
  };
  // A list's arrow on a cell that is not the current one: the cursor moves there first, and the list opens on the render that has it
  // (opening in the same click would read the old cursor, and open the list of the cell the operator was in).
  const openComboNow = useRef(openCombo);
  useEffect(() => { openComboNow.current = openCombo; });
  const [arrowOpen, setArrowOpen] = useState(0);
  useEffect(() => { if (arrowOpen > 0) openComboNow.current(); }, [arrowOpen]);

  /** F5 on the grid (also in a cell being edited): the cell is closed, the grid is left and the cursor goes to the Save button. */
  const saveKey = async (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "F5" || !grid) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing) {
      const column = columns[cursor.col];
      if (column && !column.options) { if (!(await commit())) return; } else { setComboStart(""); }
      setEditing(false);
    }
    activeById("mp-save")?.focus();
  };

  const gridKeys = async (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editing || shownRows.length === 0) return;
    const page = Math.max(1, Math.floor(viewHeight / ROW_HEIGHT) - 1);
    const column = columns[cursor.col];
    const ctrl = event.ctrlKey || event.metaKey;
    const comboHere = Boolean(column?.options) && editableAt(cursor.row, column);
    // F7 on Formula Approved and the other entries that keep a document with the row (Small_Entry KeyUp): the file opens in a new tab.
    if (event.key === "F7" && DOCUMENT_ENTRIES.has(def?.entryId ?? 0)) {
      event.preventDefault();
      const record = records[shownRows[cursor.row]];
      const processKey = Number(valueIn(record, "process_key") ?? "") || 0;
      if (processKey > 0) {
        try {
          const file = await call<{ document: { name: string; type: string; data: string } | null }>("document", { processKey });
          if (file.document) {
            const bytes = Uint8Array.from(atob(file.document.data), (char) => char.charCodeAt(0));
            window.open(URL.createObjectURL(new Blob([bytes], { type: file.document.type })), "_blank", "noopener");
          }
        } catch (error) { await ask(error instanceof Error ? error.message : String(error), "Document"); }
      }
      return;
    }
    // Shift+↑ / Shift+↓ select rows, for Excel's Sum / Count / Average of a number column.
    if (event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const end = Math.max(0, Math.min(shownRows.length - 1, (selectionEnd ?? cursor.row) + (event.key === "ArrowDown" ? 1 : -1)));
      setSelectionEnd(end === cursor.row ? null : end);
      reveal(end, cursor.col);
      return;
    }
    // Ctrl+Shift+← / →: the current column moves one place; the cursor goes with it (as the master).
    if (ctrl && event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight") && column) {
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      if (columns[cursor.col + step] && cursor.col + step >= frozen && cursor.col >= frozen) { layout.shiftColumn(column.key, step); setCursor({ row: cursor.row, col: cursor.col + step }); }
      return;
    }
    if (ctrl && event.key.toLowerCase() === "f") { event.preventDefault(); activeById("se-find")?.focus(); return; }
    if (ctrl && event.key.toLowerCase() === "z") { event.preventDefault(); if (column) restoreCell(cursor.row, column); return; }
    if (ctrl && event.key.toLowerCase() === "c") { event.preventDefault(); await copyCell(); return; }
    if (ctrl && event.key.toLowerCase() === "v") { event.preventDefault(); await pasteCell(); return; }
    if (ctrl && event.key.toLowerCase() === "a") {
      // Ctrl+A: the grid as shown, headings first, to the clipboard for Excel.
      event.preventDefault();
      await navigator.clipboard?.writeText(gridText(columns.map((candidate) => candidate.caption), shownRows.map((index) => columns.map((candidate) => shownValue(candidate, records[index][candidate.key] ?? ""))))).catch(() => undefined);
      setMessage(`${shownRows.length} rows copied`);
      return;
    }
    if (event.key === "F8" && column && !column.options && !column.boolean && editableAt(cursor.row, column)) { event.preventDefault(); void rowPicker.copyPrevious(column); return; }
    if (event.key === "F3") { event.preventDefault(); findNext(); return; }
    if (event.key === "F5") { event.preventDefault(); activeById("mp-save")?.focus(); return; }
    if ((event.key === "F4" || (event.altKey && event.key === "ArrowDown")) && comboHere) { event.preventDefault(); openCombo(); return; }
    if (event.key === "Delete" && def?.canDelete) { event.preventDefault(); await deleteSelected("selection"); return; }
    // Type to find, as the master's grid: letters search the current column, Backspace takes one back, Esc clears.
    if (typed !== "" && (event.key === "Backspace" || event.key === "Escape")) {
      event.preventDefault();
      const search = event.key === "Escape" ? "" : typed.slice(0, -1);
      setTyped(search);
      if (search !== "" && column) {
        const found = findIn(search, column);
        setTypedAnywhere(found.anywhere);
        if (found.at >= 0) moveTo(found.at, cursor.col);
      }
      return;
    }
    // Space ticks or unticks a tick box.
    if (event.key === " " && column?.boolean && !ctrl && !event.altKey) { event.preventDefault(); toggleTick(shownRows[cursor.row], column); return; }
    if (event.key.length === 1 && !ctrl && !event.altKey && column) {
      event.preventDefault();
      if (!findMode.current && editableAt(cursor.row, column)) {
        if (column.options) { openCombo(event.key); return; }
        // The first key goes through KeyPressEdit too: refused, replaced (a date's space) or typed.
        const record = records[shownRows[cursor.row]];
        // A blank date cell: T, S, E, F, L (either case) fill the date straight away; a cell with a date is never changed by them.
        if (editorKindOf(column.fieldType) === "date" && /^[a-z]$/i.test(event.key) && String(record[column.key] ?? "").trim() === "") {
          const date = tools.dateShortcut(event.key, "");
          if (date !== null) {
            const index = shownRows[cursor.row];
            const next = { ...record, [column.key]: date };
            setRecords((rows) => rows.map((row, at) => (at === index ? next : row)));
            settleEdited(index, next);
            return;
          }
        }
        const key = fitCase(column.setup, event.key, 0);
        const outcome = keyPress(keyContext(column, record, ""), key);
        if (outcome.message) { await ask(outcome.message, "Typed Character not allowed"); return; }
        if (outcome.replaceWith !== undefined) {
          const index = shownRows[cursor.row];
          const next = { ...record, [column.key]: outcome.replaceWith };
          setRecords((rows) => rows.map((row, at) => (at === index ? next : row)));
          settleEdited(index, next);
          return;
        }
        if (!outcome.refused && mayType(column, "", key)) startEdit(key);
        return;
      }
      const search = typed + event.key;
      const found = findIn(search, column);
      // A typed text of separators only ("/") waits for the next character; otherwise a character that finds nothing is dropped.
      if (found.at >= 0 || found.empty) { setTyped(search.toUpperCase()); setTypedAnywhere(found.anywhere); setSelectionEnd(null); if (found.at >= 0) moveTo(found.at, cursor.col); }
      return;
    }
    setTyped("");
    if (!event.shiftKey && event.key !== "Shift") setSelectionEnd(null);
    if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "PageDown", "PageUp", "Home", "End"].includes(event.key)) findMode.current = true;
    const moves: Record<string, () => void> = {
      ArrowDown: () => moveTo(cursor.row + 1, cursor.col),
      ArrowUp: () => moveTo(cursor.row - 1, cursor.col),
      ArrowRight: () => moveTo(cursor.row, cursor.col + 1),
      ArrowLeft: () => moveTo(cursor.row, cursor.col - 1),
      PageDown: () => moveTo(cursor.row + page, cursor.col),
      PageUp: () => moveTo(cursor.row - page, cursor.col),
      Home: () => (event.ctrlKey ? moveTo(0, 0) : moveTo(cursor.row, 0)),
      End: () => (event.ctrlKey ? moveTo(shownRows.length - 1, columns.length - 1) : moveTo(cursor.row, columns.length - 1)),
      // Enter on a closed cell (reached by a click) goes on to the next open one and opens it.
      Enter: () => {
        if (editableAt(cursor.row, column)) { startEdit(); return; }
        const next = nextEntry(cursor.row, cursor.col);
        if (next) { editOnArrive.current = true; findMode.current = false; moveTo(next.row, next.col); }
      },
      F2: () => startEdit(),
      Tab: () => { const col = nextEditable(cursor.col, event.shiftKey ? -1 : 1); if (col >= 0) moveTo(cursor.row, col); },
    };
    const move = moves[event.key];
    if (move) { event.preventDefault(); move(); return; }
    if (event.key === "Escape") { event.preventDefault(); void leave(); }
  };

  /**
   * The selected rows' Sum / Count / Average in the status bar, as Excel (and the master) show
   * them: two or more rows selected on a number column.
   */
  const totals = (() => {
    const column = columns[cursor.col];
    if (editing || selectionEnd === null || !column || !["N", "C"].includes(column.fieldType)) return null;
    return totalsOf(selectedPositions().map((position) => records[shownRows[position]]?.[column.key] ?? ""), column.decimals);
  })();
  const inSelection = (position: number) => selectionEnd !== null && position >= Math.min(cursor.row, selectionEnd) && position <= Math.max(cursor.row, selectionEnd);

  /** Print, Preview, Excel, PDF and CSV of the grid as shown (features/grid/useGridOutput). */
  const buildTable = () => exportTableFrom(
    {
      company: who.company,
      title: def?.caption || title,
      titleRight: def?.firstCombo && first ? `${def.firstCombo.label}: ${first.text}` : "",
      footerCenter: shownRows.length === liveRows.length ? `${liveRows.length} records` : `${shownRows.length} of ${liveRows.length} records (filtered)${sort ? ", sorted" : ""}`,
    },
    columns.map((column) => {
      const kind = column.options ? "text" : kindOf(column);
      return { caption: column.caption, kind, decimals: column.decimals, align: kind === "number" ? "right" : kind === "date" ? "center" : column.align === "C" ? "center" : column.align === "R" ? "right" : "left", width: widthOf(column), summed: ["N", "C"].includes(column.fieldType) && !NOT_SUMMED.test(column.key) };
    }),
    shownRows.map((index) => columns.map((column) => records[index][column.key] ?? "")),
  );
  // The report columns' VLOOKUP can take figures from this grid too (the rows as shown).
  useLookupSource({ titles: [def?.caption || title, title], captions: columns.map((column) => column.caption), rows: () => buildTable().rows }, records);
  const output = useGridOutput({
    table: buildTable,
    name: `${def?.caption || title}${first ? ` - ${first.text}` : ""}`,
    sheet: first?.text || "Entry",
    csv: () => [columns.map((column) => column.caption), ...shownRows.map((index) => columns.map((column) => shownValue(column, records[index][column.key] ?? "")))],
    shownRows: shownRows.length,
    totalRows: liveRows.length,
    unsaved,
    userName: who.user,
    width: columns.reduce((sum, column) => sum + widthOf(column), 0),
    ask,
    onPreviewClose: () => gridFocus.current?.focus({ preventScroll: true }),
  });

  // ---- Quit_Click / Cancel_Click / Refresh_Click / Save_Click
  const leave = async () => {
    if (await confirmLeave(ask)) onClose();
  };
  // The window's × (main menu tabs) asks the same.
  useWindowCloser(() => { void leave(); });

  const clearGrid = useCallback(() => {
    setSetoffs({});
    setGrid(null);
    setRecords([]);
    setEdited(new Set());
    setDeleted(new Set());
    setEditing(false);
    setFind("");
    setSort(null);
    setRowFilter("all");
    clearFilters();
    setTyped("");
    setSelectionEnd(null);
    setCopied(null);
    setMenu(null);
  }, [clearFilters]);

  const cancel = async () => {
    if (unsaved && (await ask("There are unsaved changes in the grid.\nDiscard the changes?", "Discard Changes", ["Yes", "No"], "No")) !== "Yes") return;
    clearGrid();
  };

  const refresh = async () => {
    // As the master: changed rows (and a cell being typed in) are counted, and No is the default.
    const pending = edited.size + (editing && !edited.has(shownRows[cursor.row]) ? 1 : 0);
    if ((await ask(refreshQuestion(pending), "Refresh", ["Yes", "No"], "No")) !== "Yes") return;
    setEditing(false);
    await loadGrid(first);
  };

  /** A pen filter was chosen: an open editor is taken first, then the first row shown opens for editing at its first editable column. */
  const applyRowFilter = async (value: RowFilter) => {
    if (editing && !(await commit())) return;
    setEditing(false);
    setRowFilter(value);
    editOnArrive.current = true;
    setCursor({ row: 0, col: Math.max(0, columns.findIndex((column) => column.editable)) });
    scroller.current?.scrollTo({ top: 0 });
    keepGridFocus(gridFocus);
  };

  /** The Log button: every save of the row under the cursor (LOG_SMALLENTRY), the Add first, each edit after it. */
  const showLog = async () => {
    const record = records[shownRows[cursor.row]];
    if (!record) return;
    setBusy("Reading log");
    const body = await call<{ log: LogTable }>("log", { state: state(), values: record }).catch((error: unknown) => ({ log: { columns: [], rows: [], message: error instanceof Error ? error.message : String(error) } }));
    setBusy("");
    if (body.log.columns.length === 0) { await ask(body.log.message || "No log has been saved for this record yet", `${def?.caption || title} Log`); return; }
    setLogTable(body.log);
  };

  const save = async () => {
    if (!def || !grid) return;
    if (editing && !(await commit())) return;
    if (!def.rights.edit) { await ask("Entry Rights Not Available For User", "Rights Validation"); return; }
    // Outstanding Allocation saves the receipt chosen above with the set-offs typed against its bills.
    const allocation = grid.detail ? {
      receipt: records[shownRows[cursor.row]],
      detail: grid.detail.rows.filter((bill) => Number((setoffs[bill.led_key] ?? "").replace(/,/g, "")) > 0).map((bill) => ({ led_key: bill.led_key, setoff: setoffs[bill.led_key] })),
    } : null;
    if (allocation ? !allocation.receipt || allocation.detail.length === 0 : edited.size === 0) { await ask("Nothing has been changed", "Entry Save"); return; }
    const changedRows = [...edited].sort((a, b) => a - b);
    // Func_BlankFieldValidation, as the master's: a compulsory column on screen and open on the row may not be blank.
    const blank = allocation ? "" : blankCompulsory(changedRows.map((index) => ({ rowNumber: index + 1, deleted: deleted.has(index), valueOf: (key: string) => records[index][key] })), setupColumns, (rowNumber, column) => isEditable(rowNumber - 1, column));
    if (blank !== "") { await ask(blank, BLANK_COMPULSORY_TITLE); return; }
    // Challan/Order Close (entry 31): a Setoff, typed or loaded with the row, may not take Bill Qty + Setoff over the Order.
    if (def.entryId === 31) {
      const figure = (record: Record<string, string>, name: string) => Math.round((toDecimal(valueIn(record, name) ?? "") || 0) * 1e4) / 1e4;
      const over = records.findIndex((record, at) => !deleted.has(at) && figure(record, "ag_qty") + figure(record, "setof_qty") > figure(record, "quantity") + 1e-9);
      if (over >= 0) {
        const record = records[over];
        const at = shownRows.indexOf(over);
        if (at >= 0) setCursor({ row: at, col: Math.max(0, columns.findIndex((column) => column.key.toLowerCase() === "setof_qty")) });
        await ask(`Row ${(at >= 0 ? at : over) + 1}: Bill Qty ${figure(record, "ag_qty")} + Setoff ${figure(record, "setof_qty")} is more than Order ${figure(record, "quantity")}. Correct the Setoff to continue.`, "Entry Validation");
        return;
      }
    }
    if ((await ask("Confirm to save data?", "Confirm Save", ["Yes", "No"], "Yes")) !== "Yes") return;
    let editPassword: string | undefined;
    if (def.rights.editPassword) {
      const password = await messageBox.prompt("Enter Password", "Edit Password", { password: true });
      if (password === null) return;
      editPassword = password;
    }
    setBusy("Saving");
    try {
      const rows = allocation ? [{ values: allocation.receipt, deleted: false }] : changedRows.map((index) => ({ values: records[index], deleted: deleted.has(index) }));
      const reply = await call<SaveReply>("save", { state: state(), rows, editPassword, ...(allocation ? { detail: allocation.detail } : {}) });
      if (!reply.ok) { await ask(reply.message, reply.needs ? "Password" : "Entry Validation"); return; }
      setWarnings([...def.unsupported, ...reply.warnings]);
      setMessage(reply.message);
      clearGrid();
    } catch (error) {
      await ask(error instanceof Error ? error.message : String(error), "Entry Validation");
    } finally {
      setBusy("");
    }
  };

  if (fatal) return <div className="mp-screen"><div className="mp-combos"><b>{title}</b></div><p className="mp-fatal" role="alert">{fatal}</p></div>;

  const current = grid ? records[shownRows[cursor.row]] : undefined;
  const cursorColumn = columns[cursor.col];
  const lefts = columnLefts(columns, widthOf, ROW_MARKER_WIDTH);
  const alignOf = (column: EntryColumn) => (column.align === "R" ? "right" : column.align === "C" ? "center" : "left");
  // The header's lines: the lists, then the dates and text boxes, three to a line; the first combo's line comes last.
  const byThree = <T,>(items: readonly T[]) => Array.from({ length: Math.ceil(items.length / 3) }, (_, at) => items.slice(at * 3, at * 3 + 3));
  const headLines = [...byThree(def?.controls.filter((control) => control.type === "LB") ?? []), ...byThree(def?.controls.filter((control) => control.type !== "LB") ?? [])];
  const lastLine = headLines.length + 1;
  const headLocked = Boolean(grid) || Boolean(busy);
  return (
    <div ref={screenRef} className={`mp-screen ${locked && def ? "mp-locked" : ""}`} role="region" aria-label={def?.caption || title} onKeyDownCapture={(event) => void saveKey(event)}>
      {/*
        The header in three lines that line up like a grid: the lists, then the dates and text boxes,
        then the first combo with Show / Quit. Every label and every field starts at the same place in
        its column (three columns of label + field), whatever the entry's setup shows.
      */}
      <div className="mp-combos se-head" ref={headRef} role="group" aria-label={`${def?.caption || title} selection`}>
        {headLines.map((line, row) => line.map((control, at) => (
          <Fragment key={control.name}>
            <span className="se-label" style={{ gridRow: row + 1, gridColumn: at * 2 + 1 }} title={control.tooltip || undefined}>{control.label}</span>
            <span className="se-field" style={{ gridRow: row + 1, gridColumn: at * 2 + 2 }} title={control.tooltip || undefined}>
              {control.type === "LB" ? (
                <SearchCombo
                  ariaLabel={control.label}
                  options={control.options}
                  value={control.options.find((option) => option.text === controls[control.name]) ?? null}
                  disabled={headLocked}
                  onChoose={(option) => setControls((currentControls) => ({ ...currentControls, [control.name]: option.text }))}
                />
              ) : control.type === "DT" ? (
                <DateField
                  ariaLabel={control.label}
                  value={controls[control.name] ?? ""}
                  tools={tools}
                  disabled={headLocked || def?.entryId === PRODUCTION_PLANING}
                  required
                  onChange={(value) => setControls((currentControls) => ({ ...currentControls, [control.name]: value }))}
                />
              ) : (
                <input
                  className="mp-control"
                  aria-label={control.label}
                  value={controls[control.name] ?? ""}
                  disabled={headLocked}
                  onChange={(event) => { const value = event.target.value; setControls((currentControls) => ({ ...currentControls, [control.name]: value })); }}
                />
              )}
            </span>
          </Fragment>
        )))}
        {def?.firstCombo && (
          <>
            <span className="se-label" style={{ gridRow: lastLine, gridColumn: 1 }}>{def.firstCombo.label}</span>
            {/* Leaving the first combo fills the grid: Enter (or a choice) does it here. */}
            <span className="se-field se-first" style={{ gridRow: lastLine, gridColumn: "2 / 4" }}>
              <SearchCombo
                ariaLabel={def.firstCombo.label}
                options={firstOptions}
                value={first}
                reselect
                disabled={headLocked}
                onChoose={(option) => { setFirst(option); rememberFirst(selection, entryName, option); void loadGrid(option); }}
              />
            </span>
          </>
        )}
        <span className="se-actions" style={{ gridRow: lastLine, gridColumn: def?.firstCombo ? "4 / 7" : "1 / 7" }}>
          {!grid && <button type="button" data-hotkey="h" aria-keyshortcuts="Alt+H" className="mp-btn mp-btn-blue" onClick={() => void loadGrid(first)} disabled={Boolean(busy) || locked || (Boolean(def?.firstCombo) && !first)}><Icon name="list" /><HotkeyLabel text="Show" hotkey="h" /></button>}
          {!grid && <button type="button" data-hotkey="q" aria-keyshortcuts="Alt+Q" className="mp-btn mp-btn-red" onClick={() => void leave()}><Icon name="quit" /><HotkeyLabel text="Quit" hotkey="q" /></button>}
          {busy && <span className="mp-busy">{busy}…</span>}
          {grid?.balance && <span className="mp-balance">{grid.balance}</span>}
                    {grid?.finalAmount && <span className="mp-balance">{grid.finalAmount}</span>}
        </span>
        {/* As the account help's "F8 Ledger": the key and what it does, at the right end of the first combo's line. */}
        {grid && <kbd className="mp-help-f1 se-f5-hint" style={{ gridRow: lastLine, gridColumn: 7 }} title="F5 leaves the grid and goes to the Save button"><b>F5</b> to Save</kbd>}
        <span className="mp-heading se-title" style={{ gridRow: 1, gridColumn: 7 }}>{def?.caption || title}{def && def.rights.restricted && !def.rights.edit ? " · Rights: view only" : ""}</span>
      </div>

      {grid ? (
        <div className="mp-update" style={lyTotals ? { gridTemplateRows: "minmax(0,1fr) auto" } : undefined}>
          <div className="mp-scroll" ref={scroller} onScroll={(event) => { setScrollTop(event.currentTarget.scrollTop); if (footerRow.current) footerRow.current.scrollLeft = event.currentTarget.scrollLeft; }}>
            <div
              ref={gridFocus}
              tabIndex={0}
              role="grid"
              aria-label={def?.caption || title}
              aria-rowcount={shownRows.length}
              className="mp-grid se-grid"
              style={{ height: (shownRows.length + 1) * ROW_HEIGHT }}
              onKeyDown={(event) => void gridKeys(event)}
              onContextMenu={(event) => {
                event.preventDefault();
                if (editing) return;
                // The menu acts on the cell clicked: the cursor goes there first, unless it is inside the selection.
                const cell = cellAt(event);
                const col = cell ? columns.findIndex((column) => column.key === cell.key) : -1;
                if (cell && col >= 0 && !inSelection(cell.row) && (cell.row !== cursor.row || col !== cursor.col)) { setSelectionEnd(null); moveTo(cell.row, col); }
                setMenu({ x: event.clientX, y: event.clientY });
              }}
            >
              <div className="mp-row mp-head" style={{ top: 0 }}>
                <RowFilterButton value={rowFilter} onChange={(value) => void applyRowFilter(value)} onClosed={() => keepGridFocus(gridFocus)} />
                {columns.map((column, index) => {
                  const fixed = frozenCell(index, frozen, lefts);
                  const ruled = rowRuled(column.setup, column.editable);
                  return (
                    <div key={column.key} className={`mp-cell ${fixed.className} ${filters[column.key] ? "mp-filtered" : ""} ${column.editable ? "" : "mp-head-readonly"} ${ruled ? "mp-head-rowruled" : ""} ${column.addon ? "mp-head-addon" : ""} ${headCurrent(index === cursor.col)}`} style={{ width: widthOf(column), textAlign: alignOf(column), ...fixed.style }} title={`${column.caption}${column.editable ? (ruled ? " (editable on some rows only; grey cells are closed)" : "") : " (read-only)"}${column.tooltip ? ` · ${tooltipText(column.tooltip)}` : ""} · click to sort · ▾ to filter`}>
                      <button type="button" className="mp-head-label" onClick={() => setSort((currentSort) => (currentSort?.key === column.key && currentSort.dir === "asc" ? { key: column.key, dir: "desc" } : currentSort?.key === column.key ? null : { key: column.key, dir: "asc" }))}>
                        {column.caption}{sort?.key === column.key && <i>{sort.dir === "asc" ? " ▲" : " ▼"}</i>}
                      </button>
                      <FilterButton caption={column.caption} onOpen={() => columnFilters.open(column.key, valuesOf(column))} />
                      {layout.resizeHandle(column)}
                      <FilterPopup state={columnFilters} columnKey={column.key} caption={column.caption} kind={kindOf(column)} values={columnFilters.openFilter === column.key ? valuesOf(column) : []} area={scroller} />
                    </div>
                  );
                })}
              </div>
              {shownRows.slice(startIndex, endIndex).map((index, offset) => {
                const position = startIndex + offset;
                const record = records[index];
                return (
                  <div key={index} className={`mp-row ${position % 2 ? "mp-alt" : ""} ${position === cursor.row ? "mp-current-row" : ""} ${edited.has(index) ? "mp-edited" : ""} ${inSelection(position) ? "mp-selected" : ""} ${linkedToMain(record) ? "se-linked" : ""}`} style={{ top: (position + 1) * ROW_HEIGHT }}>
                    <div className="mp-cell mp-rownum" aria-hidden="true">{position === cursor.row ? "▶" : edited.has(index) ? "✎" : ""}</div>
                    {columns.map((column, col) => {
                      const here = position === cursor.row && col === cursor.col;
                      const open = isEditable(index, column);
                      const fixed = frozenCell(col, frozen, lefts);
                      return (
                        <div
                          key={column.key}
                          role="gridcell"
                          data-cell={`${position}:${column.key}`}
                          tabIndex={-1}
                          aria-selected={here}
                          aria-readonly={!open}
                          className={`mp-cell ${fixed.className} ${here ? "mp-current" : ""} ${open ? "" : column.editable ? "mp-readonly mp-row-closed" : "mp-readonly"} ${open && column.options ? "mp-combo-cell" : ""}`}
                          style={{ width: widthOf(column), textAlign: alignOf(column), ...fixed.style }}
                          onMouseDown={(event) => {
                            if (editing && here) return;
                            event.preventDefault();
                            // Shift+click extends a row selection; dragging down or up with the button held does too.
                            if (event.shiftKey && !editing) { gridFocus.current?.focus({ preventScroll: true }); setSelectionEnd(position === cursor.row ? null : position); return; }
                            // A right-click inside the selection keeps it, for Copy / Paste / Delete on the menu.
                            if (event.button !== 0 && inSelection(position)) return;
                            if (event.button === 0) dragSelect.current = true;
                            const go = () => { gridFocus.current?.focus({ preventScroll: true }); if (position !== cursor.row) { setTyped(""); findMode.current = true; } setSelectionEnd(null); moveTo(position, col); };
                            // A click on a tick box ticks it, as C1FlexGrid's check box column does.
                            const tick = () => { if (column.boolean && event.button === 0 && open) toggleTick(index, column); };
                            if (editing) void commit().then((ok) => { if (ok) { go(); tick(); } }); else { go(); tick(); }
                          }}
                          onDoubleClick={() => startEdit()}
                          onMouseEnter={(event) => { if (dragSelect.current && event.buttons === 1 && !editing && position !== (selectionEnd ?? cursor.row)) setSelectionEnd(position === cursor.row ? null : position); }}
                        >
                          {here && editing && column.options ? (
                            <GridCombo
                              options={listFor(column, record, columns) ?? column.options}
                              current={editText}
                              pointAt={def?.entryId === 46 && column.key.toLowerCase() === "name" ? lastNameEntered(records, deleted, shownRows[position]) : ""}
                              startWith={comboStart}
                              place={comboAt}
                              onPick={(text, step) => void finishCombo(text, step)}
                              onCancel={() => { setEditing(false); setComboStart(""); gridFocus.current?.focus({ preventScroll: true }); }}
                            />
                          ) : here && editing ? (
                            <span className="mp-editor-wrap">
                              <input
                                ref={(element) => element?.focus({ preventScroll: true })}
                                className="mp-editor"
                                style={{ textAlign: column.align === "R" ? "right" : "left" }}
                                inputMode={["N", "C", "I"].includes(column.fieldType) ? "decimal" : undefined}
                                value={editText}
                                onChange={(event) => {
                                  // A time cell builds a proper hh:mm as it is typed (features/grid/timeInput).
                                  const typed = column.addon && column.key.toLowerCase().startsWith("input_") && isTimeCaption(column.caption) ? timeTyping(editText, event.target.value) : event.target.value;
                                  if (typed !== null && mayType(column, editText, typed)) setEditText(typed);
                                }}
                                onKeyDown={(event) => void editorKeys(event)}
                              />
                              {tools.buttons(editorKindOf(column.fieldType), editText, setEditText, numberRules(column.setup), false, undefined, plainNumber(column))}
                            </span>
                          ) : (
                            <>
                              {column.boolean ? <span className={`se-tick${(record[column.key] ?? "").trim().toLowerCase() === "true" ? " se-ticked" : ""}`} role="checkbox" aria-checked={(record[column.key] ?? "").trim().toLowerCase() === "true"} aria-label={column.caption} /> : <FoundText text={shownValue(column, record[column.key] ?? "")} typed={here ? typed : ""} kind={findKindOf(column)} />}
                              {open && column.options ? (
                                <span className="mp-combo-arrow" role="presentation" title="Show the list (Alt+↓ or F4)"
                                  onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); if (editing) return; setSelectionEnd(null); setCursor({ row: position, col }); setArrowOpen((count) => count + 1); }}>
                                  <svg className="ui-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
                                </span>
                              ) : null}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
          {/* Last Year Outstanding: the total line - Balance (opening less pending) under Book, the Amount and Pending Amount totals under their columns. */}
          {lyTotals && lyOpening && (
            <div ref={footerRow} className="se-footer" role="row" aria-label="Totals">
              <div className="se-footer-inner">
                <div className="mp-cell mp-rownum" aria-hidden="true" />
                {columns.map((column) => {
                  const key = column.key.toLowerCase();
                  const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  const text = key === "book" ? `Balance : ${money(Math.abs(lyTotals.left))}`
                    : key === "amount" ? money(lyTotals.amount)
                    : key === "pend_amt" ? money(lyTotals.pending)
                    : key === "doc_date" ? "Total" : "";
                  return <div key={column.key} className={`mp-cell se-footer-cell${key === "amount" || key === "pend_amt" || key === "doc_date" ? " se-footer-right" : ""}`} style={{ width: widthOf(column) }} title={key === "book" ? "Opening less the Pending Amount entered: what is left to enter bills for" : undefined}>{text}</div>;
                })}
              </div>
            </div>
          )}
          {menu && cursorColumn && (
            <GridMenu at={menu} onClose={() => { setMenu(null); keepGridFocus(gridFocus); }} items={[
              { label: "Copy (Ctrl+C)", onClick: () => void copyCell() },
              { label: "Paste (Ctrl+V)", disabled: !copied, onClick: () => void pasteCell() },
              ...(selectionEnd !== null ? [{ label: `Copy Selection "${cursorColumn.caption.replace(/^\* /, "")}" (${selectedPositions().length} rows)`, title: "Copy only the selected rows of this column", onClick: () => void copySelection() }] : []),
              { label: `Copy Column "${cursorColumn.caption.replace(/^\* /, "")}"`, title: "Copy the entire column with its heading, to paste in Excel, Word or Notepad", onClick: () => void copyColumn(true) },
              { label: `Copy Column "${cursorColumn.caption.replace(/^\* /, "")}" (Values Only)`, title: "Copy the column values without the heading", onClick: () => void copyColumn(false) },
              ...freezeMenuItems(setupColumns, cursorColumn.key, frozen, setFrozenChosen),
              ...columnMenuItems(layout, cursorColumn.key, () => setColumnChooser(true)),
              { label: "Restore Cell Value (Ctrl+Z)", onClick: () => restoreCell(cursor.row, cursorColumn) },
              { label: "Delete Row", disabled: !def?.canDelete, title: def?.canDelete ? undefined : "This entry does not delete rows", onClick: () => void deleteSelected("row") },
              { label: "Delete Selection (Del)", disabled: !def?.canDelete, title: def?.canDelete ? undefined : "This entry does not delete rows", onClick: () => void deleteSelected("selection") },
            ]} />
          )}
        </div>
      ) : (
        <div className="mp-update mp-empty-grid" aria-hidden="true" />
      )}

      {grid?.detail && (
        <BillsGrid
          bills={grid.detail.rows}
          setoffs={setoffs}
          receiptAmount={Number((current?.AMOUNT ?? "").replace(/,/g, "")) || 0}
          receiptLabel={current?.full_docno ?? ""}
          onChange={(key, value) => setSetoffs((now) => ({ ...now, [key]: value }))}
          onRefused={(text) => ask(text, "Entry Validation")}
          onDone={() => activeById("mp-save")?.focus()}
        />
      )}

      {grid && (
        <GridButtons
          source="small-entry"
          busy={Boolean(busy)}
          save={{ onClick: () => void save(), disabled: !def?.rights.edit || Boolean(def?.unsupported.length), title: def?.unsupported.length ? def.unsupported[0] : undefined }}
          output={output}
          refresh={{ onClick: () => void refresh() }}
          cancel={{ onClick: () => void cancel() }}
          log={logKept ? { onClick: () => void showLog(), disabled: !current, title: "The log of the row under the cursor: every save of it, side by side" } : undefined}
          quit={{ onClick: () => void leave() }}
          arrange={{ onClick: () => setColumnChooser(true), hidden: layout.hiddenColumns.length }}
          search={{ id: "se-find", value: find, onChange: (value) => { setFind(value); setCursor({ row: 0, col: cursor.col }); scroller.current?.scrollTo({ top: 0 }); }, onEnter: findNext }}
          clearFilters={filtering ? () => { clearFilters(); setFind(""); setSort(null); setRowFilter("all"); } : null}
          count={`${shownRows.length === liveRows.length ? `${liveRows.length} records` : `${shownRows.length} of ${liveRows.length}`}${edited.size - deleted.size > 0 ? ` · ${edited.size - deleted.size} changed` : ""}${deleted.size ? ` · ${deleted.size} to delete` : ""}`}
        />
      )}

      <div className="mp-status" role="status">
        <span>{def?.statusHead}</span>
        {current && cursorColumn && <span>Row {cursor.row + 1}/{shownRows.length} · {cursorColumn.caption}</span>}
        {def?.canDelete && edited.size > 0 && <span className="mp-del-hint" style={{ flex: "none", fontWeight: 700 }} title="Delete the row under the cursor (Del)">Press Del to delete row</span>}
        <span className="mp-message">{typed ? `Find in ${cursorColumn?.caption ?? ""}: ${typed}${typedAnywhere ? " (inside the text)" : ""}  (Enter to edit · Backspace · Esc)` : message || (current && cursorColumn ? [tooltipText(cursorColumn.setup.field_tooltips || cursorColumn.tooltip), cursorColumn.compulsory ? "Compulsory" : "", cursorColumn.status.replace(/\s*\/\s*$/, "")].filter(Boolean).join("   ·   ") : "")}</span>
        {totals && <span className="mp-sel-totals" title={`Selected rows of ${cursorColumn?.caption ?? ""}`}>{totals}</span>}
        {editing && cursorColumn && <span>{tools.hint(editorKindOf(cursorColumn.fieldType))}{!cursorColumn.options && !cursorColumn.boolean ? ROW_PICK_HINT : ""}</span>}
        {warnings.map((warning) => <span key={warning} className="mp-warning" title={warning}>⚠ {warning}</span>)}
      </div>
      {tools.popups}
      {rowPicker.popup}
      {output.dialogs}
      {logTable && <LogViewer table={logTable} title={`${def?.caption || title} Log`} onClose={() => { setLogTable(null); keepGridFocus(gridFocus); }} />}
      {columnChooser && (
        <ArrangeColumns
          items={layout.arrangeItems((column) => column.caption)}
          changed={layout.columnOrder.length > 0}
          onMove={layout.placeColumn}
          onToggle={layout.toggleColumn}
          onShowAll={() => layout.setHiddenColumns([])}
          onResetOrder={() => layout.setColumnOrder([])}
          onClose={() => { setColumnChooser(false); gridFocus.current?.focus({ preventScroll: true }); }}
        />
      )}
    </div>
  );
}
