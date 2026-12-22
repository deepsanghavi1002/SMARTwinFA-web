"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { parseDesktopDate } from "../../lib/master-program/legacy";
import type { HelpColumn, HelpGrid as HelpGridData } from "../../lib/report/types";
import { FilterButton, FilterPopup, useColumnFilters } from "../grid/ColumnFilter";
import { filterHolds, kindOfFieldType, sortedDistinct } from "../grid/filter";
import { FoundText } from "../grid/FoundText";
import { GridMenu, type GridMenuPlace } from "../grid/GridMenu";
import { headCurrent } from "../grid/headCursor";
import { findKindOfType, useTypeFind } from "../grid/typeFind";
import { selectionTotals } from "../grid/totals";
import { useColumnLayout } from "../grid/useColumnLayout";
import { messageBox } from "../ui/MessageBox";

/**
 * A selection help grid of the report screen (C1HelpAccount, C1HelpBook, C1HelpSchedule,
 * C1HelpAddon ..., and the Report Options): the rows the group can be limited to, each with a
 * TICK. As on the desktop the ticks can be changed only while the group is ticked (Enable_Tick);
 * Space or Enter ticks the current row, F4 ticks or unticks every row shown (by the first row's
 * tick), F6 inverts them, and typing finds the next row whose text in the current column starts
 * with what was typed (C1help_Keypress_Search), marked as the master grid marks it.
 *
 * The Tick heading's ▾ (or a right-click on it) shows all rows, the ticked ones only or the unticked
 * ones only (F8 goes round the three), and reverses the selection (F6). The view only hides rows: every
 * ticked row is still taken by the report. It is taken at the moment it is chosen, so a row does not
 * jump away as it is ticked or unticked.
 *
 * As every grid of the web version (features/grid): a heading click sorts, ▾ filters, the heading's
 * right edge sets the width, and Shift+click / Shift+↑↓ on a number column totals the selected rows.
 * The search box above narrows the rows to those whose main column (the first after Tick)
 * contains the text; with `freezeMain` Tick and the main column stay put while the grid scrolls.
 */

const ROW = 22;
const TICK_WIDTH = 52;
type TickView = "all" | "ticked" | "unticked";
const VIEW_NAME: Record<TickView, string> = { all: "All rows", ticked: "Ticked only", unticked: "Unticked only" };

type Row = Readonly<Record<string, string>>;

/** A heading as proper text: "add_remark" → "Add Remark", "CURR TYPE" → "Curr Type"; mixed case is kept ("Closing Bal."). */
export function properCaption(caption: string): string {
  return caption.replace(/_/g, " ").replace(/\s+/g, " ").trim().split(" ").map((word) => {
    if (word !== word.toUpperCase() && word !== word.toLowerCase()) return word;
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(" ");
}

/** A cell with every place the search text appears marked. */
function Marked({ text, needle }: { text: string; needle: string }) {
  if (needle === "") return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
    parts.push(text.slice(from, at), <mark key={at} className="mp-found">{text.slice(at, at + needle.length)}</mark>);
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

export function HelpGrid({ help, enabled, ticked, rowKey, filter, rowDisabled, onTicks, focusKey, hidden, disabledText, freezeMain = false, onTabOut, findSlot, groupName, onStatus, noBulk = false }: {
  /** No Select All / Invert Selection (F4, F6): the screen takes one row only. */
  noBulk?: boolean;
  help: HelpGridData;
  enabled: boolean;
  /** Keys of the ticked rows. */
  ticked: ReadonlySet<string>;
  /** A row's tick key (the addon grid's is fiel_key|sub_code). */
  rowKey: (row: Row) => string;
  /** Rows shown (the addon grid shows the chosen addon's subs only). */
  filter?: (row: Row) => boolean;
  /** A row whose tick cannot be changed (an option the setup disables). */
  rowDisabled?: (row: Row) => boolean;
  onTicks: (next: Set<string>) => void;
  /** Changing it puts the keyboard in the grid. */
  focusKey: number;
  /** Kept mounted but not shown, so its sort, filters and widths stay while another tab is open. */
  hidden?: boolean;
  disabledText?: string;
  /** Tick and the main column stay put while the grid scrolls sideways. */
  freezeMain?: boolean;
  /** Tab (or Shift+Tab) leaves the grid: the screen moves the keyboard on. */
  onTabOut?: (back: boolean) => void;
  /** Where the search box goes (the help tabs' line); without one it is not shown. */
  findSlot?: HTMLElement | null;
  /** The group's name for the status line ("Account"). */
  groupName?: string;
  /** The status line while the grid has the keyboard (DoHelpGridStatusSettings): hot keys, message, error. */
  onStatus?: (hotKeys: string, message: string, error: boolean) => void;
}) {
  const baseRows = useMemo(() => (filter ? help.rows.filter(filter) : help.rows), [help.rows, filter]);
  const shownColumns = useMemo(() => help.columns.filter((column) => column.visible && column.key.toLowerCase() !== "tick"), [help.columns]);
  const layout = useColumnLayout(shownColumns, freezeMain ? 1 : 0, (column) => Math.max(40, column.width || 90));
  const columns = layout.columns;
  const mainKey = shownColumns[0]?.key ?? "";
  const columnFilters = useColumnFilters();
  const { filters } = columnFilters;
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [cursor, setCursor] = useState(0);
  const [col, setCol] = useState(0);
  const [selectionEnd, setSelectionEnd] = useState<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  /** Type to find: the letters typed so far, in the current column. */
  const [typed, setTyped] = useState("");
  const typeFind = useTypeFind();
  /** The search box: rows whose main column contains it. */
  const [find, setFind] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const searchAt = useRef(0);
  const findInput = useRef<HTMLInputElement | null>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const up = () => { dragging.current = false; };
    document.addEventListener("mouseup", up);
    return () => document.removeEventListener("mouseup", up);
  }, []);

  useEffect(() => { if (focusKey > 0 && !hidden) box.current?.focus(); }, [focusKey, hidden]);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => { if (element.clientHeight > 0) setHeight(element.clientHeight); });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const kindOf = (column: HelpColumn) => kindOfFieldType(column.type);
  /** Text columns whose every filled cell is a number (the product help's stock, quantities, rates come typed T): shown on the right, as the number columns. */
  const numericText = useMemo(() => new Set(shownColumns.filter((column) => kindOfFieldType(column.type) === "text").filter((column) => {
    let filled = 0;
    for (const row of help.rows) {
      const value = (row[column.key] ?? "").trim();
      if (value === "") continue;
      if (!/^-?[\d,]*\.?\d+$/.test(value)) return false;
      filled += 1;
    }
    return filled > 0;
  }).map((column) => column.key)), [help.rows, shownColumns]);
  /** A cell as shown: numbers with Indian grouping and the column's decimals, as the desktop's format string. */
  const shown = (column: HelpColumn, value: string) => {
    if (kindOf(column) !== "number" || value.trim() === "") return value;
    const number = Number(value.replace(/,/g, ""));
    if (!Number.isFinite(number)) return value;
    const places = column.type === "I" ? 0 : column.decimals || (value.includes(".") ? value.split(".")[1].length : 0);
    return number.toLocaleString("en-IN", { minimumFractionDigits: places, maximumFractionDigits: places });
  };
  const needle = find.trim().toLowerCase();
  /** Whether a row passes the search box and every column filter but `except` (the one whose list is being opened). */
  const passes = (row: Row, except?: string) => (needle === "" || (row[mainKey] ?? "").toLowerCase().includes(needle)) && Object.entries(filters).every(([key, columnFilter]) => {
    if (key === except) return true;
    const column = shownColumns.find((candidate) => candidate.key === key);
    const value = row[key] ?? "";
    return !column || filterHolds(kindOf(column), columnFilter, value.replace(/,/g, ""), shown(column, value));
  });
  /** The tick view, with the keys that were ticked when it was chosen. */
  const [view, setView] = useState<{ mode: TickView; keys: ReadonlySet<string> }>({ mode: "all", keys: new Set() });
  const [menu, setMenu] = useState<GridMenuPlace | null>(null);
  // Leaving the tab, or another list of rows (the report opened again), goes back to all rows.
  const [viewOf, setViewOf] = useState(help.rows);
  if (viewOf !== help.rows || (hidden && view.mode !== "all")) { setViewOf(help.rows); setView({ mode: "all", keys: new Set() }); setMenu(null); }
  const rows = useMemo(() => {
    let list = baseRows.filter((row) => passes(row) && (view.mode === "all" || view.keys.has(rowKey(row)) === (view.mode === "ticked")));
    if (sort) {
      const column = shownColumns.find((candidate) => candidate.key === sort.key);
      const kind = column ? kindOfFieldType(column.type) : "text";
      const value = (row: Row) => row[sort.key] ?? "";
      list = [...list].sort((a, b) => {
        const order = kind === "number" ? Number(value(a).replace(/,/g, "") || 0) - Number(value(b).replace(/,/g, "") || 0)
          : kind === "date" ? (parseDesktopDate(value(a))?.getTime() ?? 0) - (parseDesktopDate(value(b))?.getTime() ?? 0)
          : value(a).localeCompare(value(b), undefined, { numeric: true, sensitivity: "base" });
        return sort.dir === "asc" ? order : -order;
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- passes reads filters, the search and shownColumns
  }, [baseRows, filters, sort, shownColumns, needle, mainKey, view]);
  const [openList, setOpenList] = useState<{ key: string; values: string[] } | null>(null);
  const valuesOf = (column: HelpColumn) => sortedDistinct(baseRows.filter((row) => passes(row, column.key)).map((row) => shown(column, row[column.key] ?? "")));

  const at = Math.min(cursor, Math.max(0, rows.length - 1));
  const atCol = Math.min(col, Math.max(0, columns.length - 1));
  const low = selectionEnd === null ? at : Math.min(at, selectionEnd);
  const high = selectionEnd === null ? at : Math.max(at, selectionEnd);
  const isSelectedRange = selectionEnd !== null && selectionEnd !== at;
  const inSelection = (index: number) => isSelectedRange && index >= low && index <= high;
  const lefts: number[] = [];
  columns.reduce((left, column, index) => { lefts[index] = left; return left + layout.widthOf(column); }, TICK_WIDTH);
  const frozenCount = freezeMain ? 1 : 0;
  const frozenStyle = (index: number) => (index < frozenCount ? { position: "sticky" as const, left: lefts[index] } : {});

  const reveal = (index: number) => {
    const element = box.current;
    if (!element) return;
    const top = (index + 1) * ROW;
    if (top < element.scrollTop + ROW) element.scrollTop = top - ROW;
    else if (top + ROW > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW - element.clientHeight;
    setScrollTop(element.scrollTop); // the rows to draw follow at once, not on the next scroll event
  };
  const revealColumn = (index: number) => {
    const element = box.current;
    const column = columns[index];
    if (!element || !column || index < frozenCount) return;
    const frozenRight = frozenCount > 0 ? lefts[0] + layout.widthOf(columns[0]) : TICK_WIDTH;
    const left = lefts[index];
    const right = left + layout.widthOf(column);
    if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth;
    if (left < element.scrollLeft + frozenRight) element.scrollLeft = Math.max(0, left - frozenRight);
  };
  const moveCol = (index: number) => { const next = Math.max(0, Math.min(columns.length - 1, index)); setCol(next); setTyped(""); revealColumn(next); };
  const move = (index: number, extend = false) => {
    const next = Math.max(0, Math.min(rows.length - 1, index));
    if (extend) setSelectionEnd(next);
    else { setSelectionEnd(null); setCursor(next); }
    reveal(next);
  };
  const canTick = (row: Row) => enabled && !(rowDisabled?.(row) ?? false);
  /** The row a tick last landed on: Shift+click ticks from it to the row clicked. */
  const tickAnchor = useRef<number | null>(null);
  /** Ticks (or unticks, as the first of them was) rows from..upto, those that can be ticked. */
  const tickRange = (from: number, upto: number, on: boolean) => {
    const next = new Set(ticked);
    for (let index = Math.min(from, upto); index <= Math.max(from, upto); index += 1) {
      const row = rows[index];
      if (!row || !canTick(row)) continue;
      if (on) next.add(rowKey(row)); else next.delete(rowKey(row));
    }
    onTicks(next);
  };
  const toggle = (index: number, range = false) => {
    const row = rows[index];
    if (!row || !canTick(row)) return;
    const on = !ticked.has(rowKey(row));
    const anchor = tickAnchor.current;
    tickAnchor.current = index;
    // With rows selected (Shift+click, mouse drag, or Shift+Arrow), clicking any selected row's checkbox ticks or unticks all selected rows, as Spacebar does.
    if (inSelection(index)) {
      tickRange(low, high, on);
      return;
    }
    if (range && anchor !== null && anchor !== index) tickRange(anchor, index, on);
    else tickRange(index, index, on);
  };

  const showView = (mode: TickView) => {
    setView({ mode, keys: new Set(ticked) });
    setCursor(0); setSelectionEnd(null); setTyped("");
    if (box.current) box.current.scrollTop = 0;
    setScrollTop(0);
    box.current?.focus();
  };
  const nextView = () => showView(view.mode === "all" ? "ticked" : view.mode === "ticked" ? "unticked" : "all");
  /** Reverse selection (F6): the rows shown, ticked become unticked and unticked ticked. */
  const reverse = async () => {
    if (noBulk || rows.length === 0) return;
    if (!enabled) { await messageBox.alert("Invert Selection Failed..\nPlease Check / Select Appropriate Group Field", "Operation Failed!"); return; }
    const next = new Set(ticked);
    for (const row of rows) {
      if (!canTick(row)) continue;
      const key = rowKey(row);
      if (ticked.has(key)) next.delete(key); else next.add(key);
    }
    onTicks(next);
  };

  const keys = async (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab" && onTabOut) { event.preventDefault(); onTabOut(event.shiftKey); return; }
    if (event.ctrlKey && event.key.toLowerCase() === "f") { event.preventDefault(); findInput.current?.focus(); return; }
    if (event.key === "F8") { event.preventDefault(); nextView(); return; }
    if (rows.length === 0) return;
    const page = Math.max(1, Math.floor(height / ROW) - 2);
    const end = selectionEnd ?? at;
    switch (event.key) {
      case "ArrowDown": event.preventDefault(); if (event.shiftKey) move(end + 1, true); else move(at + 1); setTyped(""); return;
      case "ArrowUp": event.preventDefault(); if (event.shiftKey) move(end - 1, true); else move(at - 1); setTyped(""); return;
      case "ArrowLeft": event.preventDefault(); moveCol(atCol - 1); return;
      case "ArrowRight": event.preventDefault(); moveCol(atCol + 1); return;
      case "PageDown": event.preventDefault(); move(at + page); setTyped(""); return;
      case "PageUp": event.preventDefault(); move(at - page); setTyped(""); return;
      case "Home": if (event.ctrlKey) { event.preventDefault(); move(0); } return;
      case "End": if (event.ctrlKey) { event.preventDefault(); move(rows.length - 1); } return;
      case " ":
      case "Enter": {
        // Space typed after letters is part of what is being found ("a v s"), not a tick.
        if (event.key === " " && typed) break;
        event.preventDefault();
        // With rows selected (Shift+click or Shift+↑↓) Space ticks them all, as the cursor row goes.
        if (event.key === " " && isSelectedRange) { const row = rows[at]; if (row && canTick(row)) tickRange(low, high, !ticked.has(rowKey(row))); }
        else toggle(at, event.shiftKey);
        if (event.key === "Enter") move(at + 1);
        setTyped("");
        return;
      }
      case "F6": event.preventDefault(); await reverse(); return;
      case "F4": {
        event.preventDefault();
        if (noBulk) return;
        if (!enabled) { await messageBox.alert("Select All Failed..\nPlease Check / Select Appropriate Group Field", "Operation Failed!"); return; }
        const next = new Set(ticked);
        const firstTicked = ticked.has(rowKey(rows[0]));
        for (const row of rows) {
          if (!canTick(row)) continue;
          const key = rowKey(row);
          if (!firstTicked) next.add(key); else next.delete(key);
        }
        onTicks(next);
        return;
      }
      case "Backspace": event.preventDefault(); setTyped((text) => text.slice(0, -1)); return;
      case "Escape": if (typed || selectionEnd) { event.preventDefault(); event.stopPropagation(); } setTyped(""); setSelectionEnd(null); return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const text = (typed + event.key).toUpperCase();
      const column = columns[atCol];
      if (!column) return;
      const hit = typeFind(column.key, findKindOfType(column.type), rows, shown, rows.length, (index) => shown(column, rows[index]?.[column.key] ?? ""), text, typed === "" ? at : searchAt.current);
      const index = hit.at;
      if (hit.empty) { setTyped(text); return; }
      if (index >= 0) { searchAt.current = index; move(index); setTyped(text); }
    }
  };

  const mouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    const rowElement = target.closest("[data-row]");
    if (!rowElement) return;
    const index = Number(rowElement.getAttribute("data-row"));
    const cell = target.closest("[data-col]");
    if (cell) { setCol(Number(cell.getAttribute("data-col"))); setTyped(""); }
    if (target.closest(".rp-tick")) {
      if (event.shiftKey) event.preventDefault();
      else if (!inSelection(index)) {
        setSelectionEnd(null);
        setCursor(index);
      }
      return;
    }
    if (event.shiftKey) { event.preventDefault(); setSelectionEnd(index); return; }
    setSelectionEnd(null);
    setCursor(index);
    dragging.current = true;
  };

  const mouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!dragging.current || event.buttons !== 1) return;
    const target = event.target as Element;
    const rowElement = target.closest("[data-row]");
    if (!rowElement) return;
    const index = Number(rowElement.getAttribute("data-row"));
    if (index !== at || selectionEnd !== null) setSelectionEnd(index);
  };

  const first = Math.max(0, Math.floor(scrollTop / ROW) - 5);
  const last = Math.min(rows.length, first + Math.ceil(height / ROW) + 10);
  const tickCount = baseRows.reduce((count, row) => count + (ticked.has(rowKey(row)) ? 1 : 0), 0);
  const align = (value: string) => (value === "R" ? "right" : value === "C" ? "center" : "left");
  const cellAlign = (column: HelpColumn) => ((kindOf(column) === "number" || numericText.has(column.key)) && column.align === "L" ? "right" : align(column.align));
  const totalColumn = columns[atCol];
  const totals = selectionEnd !== null && high > low && totalColumn && kindOf(totalColumn) === "number"
    ? selectionTotals(rows.slice(low, high + 1).map((row) => row[totalColumn.key] ?? ""), totalColumn.decimals || 2)
    : null;
  const filtered = Object.keys(filters).length > 0;
  const width = TICK_WIDTH + columns.reduce((sum, column) => sum + layout.widthOf(column), 0);
  const name = groupName || help.grid.replace("C1Help", "");
  const tellStatus = () => {
    if (!onStatus) return;
    if (baseRows.length === 0) onStatus("", `No records found for : ${name}`, true);
    else if (!enabled) onStatus("", `Tick ${name} in Groups to begin selection`, true);
    else onStatus(`F6 : Invert Selection / F4 : ${ticked.has(rowKey(baseRows[0])) ? "Deselect All" : "Select All"} / F8 : Ticked / Unticked / All / Shift+Click : Tick Range / Ctrl+F : Search`, `Selected ${name} will only be taken`, false);
  };
  const caption = (column: HelpColumn) => (column.key === mainKey ? column.caption.replace(/_/g, " ").toUpperCase() : properCaption(column.caption));
  const mainCaption = shownColumns[0] ? caption(shownColumns[0]) : "";

  return (
    <div className="rp-help" hidden={hidden}>
      {findSlot && !hidden && createPortal(
      <div className="rp-help-find">
        <span className="rp-help-find-icon" aria-hidden="true">⌕</span>
        <input
          ref={findInput}
          type="search"
          tabIndex={-1}
          placeholder={`Search ${mainCaption.toLowerCase()}…  (Ctrl+F)`}
          aria-label={`Search ${mainCaption}`}
          value={find}
          onChange={(event) => { setFind(event.target.value); setTyped(""); setCursor(0); setSelectionEnd(null); if (box.current) box.current.scrollTop = 0; }}
          onKeyDown={(event) => {
            if (event.key === "Escape") { event.preventDefault(); if (find !== "") setFind(""); else box.current?.focus(); }
            if (event.key === "ArrowDown" || event.key === "Enter") { event.preventDefault(); box.current?.focus(); }
          }}
        />
      </div>, findSlot)}
      <div ref={box} className={`mp-scroll rp-help-scroll ${enabled ? "" : "rp-help-off"}`} tabIndex={-1} role="grid" aria-label={help.grid} onFocus={tellStatus} onKeyDown={(event) => void keys(event)} onMouseDown={mouseDown} onMouseMove={mouseMove} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
        <div className="mp-grid" style={{ height: (rows.length + 1) * ROW, minWidth: width }}>
          <div className="mp-row mp-head" style={{ top: 0 }}>
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the Tick heading's click is the mouse's Select All; F4 does it from the keyboard */}
            <div
              className={`mp-cell rp-tick ${freezeMain ? "mp-frozen" : ""}`}
              style={{ ...(freezeMain ? { position: "sticky", left: 0 } : {}), cursor: "pointer" }}
              onClick={async () => {
                if (rows.length === 0) return;
                if (!enabled) { await messageBox.alert("Select All Failed..\nPlease Check / Select Appropriate Group Field", "Operation Failed!"); return; }
                const next = new Set(ticked);
                const firstTicked = ticked.has(rowKey(rows[0]));
                for (const row of rows) {
                  if (!canTick(row)) continue;
                  const key = rowKey(row);
                  if (!firstTicked) next.add(key); else next.delete(key);
                }
                onTicks(next);
              }}
              title="Click to toggle Select All / Deselect All (F4)"
              onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX - 4, y: event.clientY - 4 }); }}
            >
              <span className="mp-head-label">Tick</span>
              <button type="button" tabIndex={-1} className={`mp-filter-button ${view.mode === "all" ? "" : "rp-view-on"}`} aria-label="Tick view" title="Ticked / unticked rows, reverse selection" onClick={(event) => { event.stopPropagation(); setMenu({ x: event.clientX - 4, y: event.clientY - 4 }); }}>▾</button>
            </div>
            {columns.map((column, index) => (
              <div key={column.key} className={`mp-cell ${index < frozenCount ? "mp-frozen" : ""} ${filters[column.key] ? "mp-filtered" : ""} ${index === atCol ? "rp-head-on" : ""} ${headCurrent(index === atCol)}`} style={{ width: layout.widthOf(column), textAlign: cellAlign(column), ...frozenStyle(index) }} title={`${caption(column)} · click to sort · ▾ to filter`}>
                <button type="button" tabIndex={-1} className="mp-head-label" onClick={() => setSort((current) => (current?.key === column.key && current.dir === "asc" ? { key: column.key, dir: "desc" } : current?.key === column.key ? null : { key: column.key, dir: "asc" }))}>
                  {caption(column)}{sort?.key === column.key && <i>{sort.dir === "asc" ? " ▲" : " ▼"}</i>}
                </button>
                <FilterButton caption={caption(column)} onOpen={() => {
                  if (columnFilters.openFilter === column.key) { columnFilters.setOpenFilter(null); return; }
                  // Worked out once, when the filter opens (not again at every key typed in its search box).
                  const list = { key: column.key, values: valuesOf(column) };
                  setOpenList(list);
                  columnFilters.open(column.key, list.values);
                }} skipTab />
                {layout.resizeHandle(column)}
                <FilterPopup state={columnFilters} columnKey={column.key} caption={caption(column)} kind={kindOf(column)} values={columnFilters.openFilter === column.key && openList?.key === column.key ? openList.values : []} area={box} floating />
              </div>
            ))}
          </div>
          {rows.slice(first, last).map((row, offset) => {
            const index = first + offset;
            const on = ticked.has(rowKey(row));
            const selected = selectionEnd !== null && index >= low && index <= high;
            return (
              <div key={index} className={`mp-row ${index % 2 ? "mp-alt" : ""} ${index === at ? "mp-current-row" : ""} ${selected ? "mp-selected" : ""} ${on ? "rp-row-ticked" : ""}`} style={{ top: (index + 1) * ROW }} data-row={index}>
                {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a click on the tick cell ticks the row; the grid's keys tick it from the keyboard */}
                <div
                  className={`mp-cell rp-tick ${freezeMain ? "mp-frozen" : ""}`}
                  style={freezeMain ? { position: "sticky", left: 0 } : undefined}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).tagName !== "INPUT") {
                      toggle(index, event.shiftKey);
                    }
                  }}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!canTick(row)}
                    onChange={() => undefined}
                    onClick={(event) => toggle(index, event.shiftKey)}
                    aria-label="Tick"
                    tabIndex={-1}
                    title="Click to tick · Shift+Click ticks every row from the last one ticked"
                  />
                </div>
                {columns.map((column, columnIndex) => {
                  const text = shown(column, row[column.key] ?? "");
                  const here = index === at && columnIndex === atCol;
                  return (
                    <div key={column.key} data-col={columnIndex} className={`mp-cell ${columnIndex < frozenCount ? "mp-frozen" : ""} ${here ? "rp-cell-on" : ""}`} style={{ width: layout.widthOf(column), textAlign: cellAlign(column), ...frozenStyle(columnIndex) }}>
                      {here && typed ? <FoundText text={text} typed={typed} kind={findKindOfType(column.type)} /> : column.key === mainKey ? <Marked text={text} needle={needle} /> : text}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <div className="rp-help-bar">
        {typed && <span className="rp-help-search">Find in {columns[atCol] ? caption(columns[atCol]) : ""}: {typed}</span>}
        {view.mode !== "all" && <button type="button" tabIndex={-1} className="rp-link" title="Show all rows" onClick={() => showView("all")}><b>{VIEW_NAME[view.mode]}</b> · Show all</button>}
        <span>{tickCount} of {baseRows.length} ticked{filtered || needle || rows.length !== baseRows.length ? ` · ${rows.length} shown` : ""}</span>
        {(filtered || needle) && <button type="button" tabIndex={-1} className="rp-link" onClick={() => { columnFilters.clearAll(); setFind(""); }}>Clear filters</button>}
        {totals && <span className="mp-sel-totals" title={`Selected rows of ${totalColumn ? caption(totalColumn) : ""}`}>{totals}</span>}
        {!enabled && <span className="rp-help-keys">{disabledText ?? "Tick the group to select from this list"}</span>}
      </div>
      {menu && !hidden && <GridMenu at={menu} onClose={() => setMenu(null)} items={[
        { label: `${view.mode === "all" ? "● " : ""}All rows`, onClick: () => showView("all") },
        { label: `${view.mode === "ticked" ? "● " : ""}Ticked only`, onClick: () => showView("ticked") },
        { label: `${view.mode === "unticked" ? "● " : ""}Unticked only`, onClick: () => showView("unticked") },
        ...(noBulk ? [] : [{ label: "Reverse selection (F6)", onClick: () => void reverse(), disabled: !enabled || rows.length === 0 }]),
      ]} />}
    </div>
  );
}
