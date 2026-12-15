"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { emptyCondition, FILTER_OPS, FILTER_TITLE, filterFromDraft, NO_VALUE_OPS, STATS_OPS } from "./filter";
import type { ColumnFilter, Condition, FilterDraft, FilterKind } from "./filter";

/**
 * The column filters of a grid: the state (`useColumnFilters`), the ▾ button in a heading
 * (`FilterButton`) and the list that opens under it (`FilterPopup`). The screen supplies each
 * column's distinct values (after the other columns' filters) and applies `filters` to its rows.
 */

export type ColumnFilters = ReturnType<typeof useColumnFilters>;
/** The values a filter list draws at most. */
const LIST_LIMIT = 400;

export function useColumnFilters() {
  const [filters, setFilters] = useState<Record<string, ColumnFilter>>({});
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const [draft, setDraft] = useState<FilterDraft | null>(null);
  const [search, setSearch] = useState("");
  const anchor = useRef<string | null>(null);

  /** Opens a column's filter list with its current settings as an editable draft (a second click closes it). */
  const open = useCallback((key: string, allValues: readonly string[], allColours?: readonly string[]) => {
    if (openFilter === key) { setOpenFilter(null); return; }
    anchor.current = null;
    const current = filters[key];
    setSearch("");
    setDraft({ key, chosen: current?.values ?? [...allValues], first: current?.first ?? emptyCondition(), join: current?.join ?? "and", second: current?.second ?? emptyCondition(), colours: allColours && allColours.length > 0 ? (current?.colours ?? [...allColours]) : null });
    setOpenFilter(key);
  }, [openFilter, filters]);

  /**
   * Apply: the draft becomes the column's filter. With text typed in the search box only the values it finds stay ticked (Excel's "Select all search results"):
   * every value starts ticked, so typing 1000 and pressing Apply used to leave all the rows showing.
   */
  const apply = useCallback((key: string, allValues: readonly string[], allColours: readonly string[] = []) => {
    if (!draft) return;
    const needle = search.trim().toLowerCase();
    const found = needle ? draft.chosen.filter((value) => (value === "" ? "(blank)" : value).toLowerCase().includes(needle)) : draft.chosen;
    const next = filterFromDraft({ ...draft, chosen: found }, allValues, allColours);
    setFilters((current) => {
      const copy = { ...current };
      if (next) copy[key] = next; else delete copy[key];
      return copy;
    });
    setOpenFilter(null);
  }, [draft, search]);

  const clear = useCallback((key: string) => {
    setFilters((current) => { const copy = { ...current }; delete copy[key]; return copy; });
    setOpenFilter(null);
  }, []);

  const clearAll = useCallback(() => { setFilters({}); setOpenFilter(null); }, []);

  // An open filter list closes when the click lands anywhere else.
  useEffect(() => {
    if (openFilter === null) return;
    const close = (event: MouseEvent) => { if (!(event.target as Element).closest(".mp-filter, .mp-filter-button")) setOpenFilter(null); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [openFilter]);

  return { filters, setFilters, openFilter, setOpenFilter, draft, setDraft, search, setSearch, anchor, open, apply, clear, clearAll };
}

/** `skipTab`: kept out of the Tab order (a screen whose Tab moves through its own fields). */
/**
 * Puts the keyboard on the filter's search box when the popup opens. A stable function: an inline ref is called again on every draw,
 * which took the keyboard back from the condition boxes while they were being typed in.
 */

export function FilterButton({ caption, onOpen, skipTab = false }: { caption: string; onOpen: () => void; skipTab?: boolean }) {
  return <button type="button" className="mp-filter-button" tabIndex={skipTab ? -1 : undefined} aria-label={`Filter ${caption}`} onClick={onOpen}>▾</button>;
}

/**
 * A column's filter list, opened under its heading from the heading's left edge; where the
 * grid has no room for it on the right (the last columns), it moves left until it shows whole.
 */
export function FilterPopup({ state, columnKey, caption, kind, values, area, floating = true, colours, withStats = false }: {
  state: ColumnFilters; columnKey: string; caption: string; kind: FilterKind; values: readonly string[]; area: RefObject<HTMLElement | null>;
  /** The cell colours the column has (CSS colours; "" a cell with none): Excel's Filter by Colour. Left out where the grid has no cell colours. */
  colours?: readonly string[];
  /** The grid can work out the column's average and ranks: Above / Below Average and Top / Bottom N Items are offered for a figure column. */
  withStats?: boolean;
  /** Over the page under the heading (a help list, whose scroll area would cut the list off). */
  floating?: boolean;
}) {
  const { draft, setDraft, search, setSearch, anchor, apply, clear, setOpenFilter } = state;
  // The search box takes the keyboard when the list opens, once (a ref callback ran on every render and pulled the cursor back from the condition boxes).
  const searchBox = useRef<HTMLInputElement>(null);
  const shown = draft !== null && draft.key === columnKey && state.openFilter === columnKey;
  useEffect(() => { if (shown) searchBox.current?.focus({ preventScroll: true }); }, [shown]);
  // The ticked values as a set: array lookups per value per draw were quadratic on a column of tens of thousands of values.
  const chosenSet = useMemo(() => new Set(draft?.chosen ?? []), [draft?.chosen]);
  const needle = search.trim().toLowerCase();
  const listed = useMemo(() => (needle ? values.filter((value) => (value === "" ? "(blank)" : value).toLowerCase().includes(needle)) : values), [values, needle]);
  if (!draft || draft.key !== columnKey || state.openFilter !== columnKey) return null;
  const place = (element: HTMLDivElement | null) => {
    if (!element) return;
    if (floating) {
      const heading = (element.closest("th") ?? element.parentElement)?.getBoundingClientRect();
      if (!heading) return;
      element.style.position = "fixed";
      element.style.width = `${Math.max(290, Math.round(heading.width))}px`;
      element.style.top = `${Math.round(heading.bottom)}px`;
      const width = element.getBoundingClientRect().width;
      element.style.left = `${Math.round(Math.max(4, Math.min(heading.left, window.innerWidth - width - 4)))}px`;
      // Its buttons (Apply, Clear) must stay on screen: a tall popup under a heading low on the page is lifted.
      const height = element.getBoundingClientRect().height;
      if (heading.bottom + height > window.innerHeight - 4) element.style.top = `${Math.round(Math.max(4, window.innerHeight - height - 4))}px`;
      return;
    }
    element.style.left = "0px";
    const box = element.getBoundingClientRect();
    const areaElement = area.current;
    const areaBox = areaElement?.getBoundingClientRect();
    const right = Math.min(window.innerWidth, areaBox && areaElement ? areaBox.left + areaElement.clientWidth : window.innerWidth) - 4;
    const left = Math.max(0, areaBox?.left ?? 0) + 4;
    const shift = Math.min(Math.max(0, box.right - right), Math.max(0, box.left - left));
    element.style.left = `${-shift}px`;
  };
  // A long list draws its first values only (tens of thousands of rows took seconds to draw); the search box narrows it, and Select All still takes every value.
  const drawn = listed.length > LIST_LIMIT ? listed.slice(0, LIST_LIMIT) : listed;
  const change = (update: Partial<FilterDraft>) => setDraft((current) => (current ? { ...current, ...update } : current));
  const conditionRow = (which: "first" | "second") => {
    const condition = draft[which];
    const set = (update: Partial<Condition>) => change({ [which]: { ...condition, ...update } });
    const inputType = kind === "date" ? "date" : "text";
    return (
      <div className="mp-filter-condition">
        <select aria-label={`${FILTER_TITLE[kind]} ${which === "first" ? "condition" : "second condition"}`} value={condition.op} onChange={(event) => set({ op: event.target.value })}>
          {[...FILTER_OPS[kind], ...(kind === "number" && withStats ? STATS_OPS : [])].map(([op, text]) => <option key={op} value={op}>{text}</option>)}
        </select>
        {!NO_VALUE_OPS.includes(condition.op) && (
          <input type={inputType} inputMode={kind === "number" ? "decimal" : undefined} aria-label="Value" placeholder="Value" value={condition.a} onChange={(event) => set({ a: event.target.value })} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Enter") apply(columnKey, values, colours); }} />
        )}
        {condition.op === "between" && (
          <input type={inputType} inputMode={kind === "number" ? "decimal" : undefined} aria-label="And value" placeholder="and" value={condition.b} onChange={(event) => set({ b: event.target.value })} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Enter") apply(columnKey, values, colours); }} />
        )}
      </div>
    );
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the popup only keeps a mouse press inside it from reaching the heading
    <div ref={place} className="mp-filter" role="dialog" aria-label={`Filter ${caption}`}
      // The heading the list sits in takes a mouse press to select its column and keeps the press from reaching the page (so a drag does not start text selection);
      // that also kept the condition list (a native select) from opening. A press inside the list stays in the list.
      onMouseDown={(event) => event.stopPropagation()}>
      <input type="search" placeholder="Search values…" aria-label={`Search ${caption} values`} value={search} ref={searchBox} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Enter") apply(columnKey, values, colours); if (event.key === "Escape") { event.preventDefault(); setOpenFilter(null); } }} />
      <label className="mp-filter-all">
        <input type="checkbox" checked={listed.length > 0 && listed.every((value) => chosenSet.has(value))} onChange={(event) => { const gone = new Set(listed); change({ chosen: event.target.checked ? [...new Set([...draft.chosen, ...listed])] : draft.chosen.filter((value) => !gone.has(value)) }); }} />
        <b>{needle ? "(Select all found)" : "(Select All)"}</b>
        <span className="mp-filter-tip">Shift+click: range</span>
        <span className="mp-filter-count">{listed.filter((value) => chosenSet.has(value)).length}/{listed.length}</span>
      </label>
      <ul>
        {drawn.map((value) => (
          <li key={value || "(blank)"}>
            <button
              type="button"
              role="checkbox"
              aria-checked={chosenSet.has(value)}
              className="mp-filter-value"
              onClick={(event) => {
                const tick = !chosenSet.has(value);
                const from = anchor.current === null ? -1 : listed.indexOf(anchor.current);
                const to = listed.indexOf(value);
                // Shift+click: everything from the last clicked value to this one takes this one's new state.
                const range = event.shiftKey && from >= 0 ? listed.slice(Math.min(from, to), Math.max(from, to) + 1) : [value];
                change({ chosen: tick ? [...new Set([...draft.chosen, ...range])] : (() => { const gone = new Set(range); return draft.chosen.filter((item) => !gone.has(item)); })() });
                anchor.current = value;
              }}
            >
              <span className="mp-filter-box" aria-hidden="true">{chosenSet.has(value) ? "✓" : ""}</span>{value === "" ? <em>(blank)</em> : value}
            </button>
          </li>
        ))}
        {listed.length > drawn.length && <li className="mp-filter-none">{listed.length - drawn.length} more values: type in the search box to find them.</li>}
        {listed.length === 0 && <li className="mp-filter-none">No value matches.</li>}
      </ul>
      {colours && colours.length > 1 && draft.colours && (
        <div className="mp-filter-colours">
          <b className="mp-filter-kind">🎨 Filter by Colour</b>
          <div className="mp-filter-swatches">
            {colours.map((colour) => {
              const on = draft.colours?.includes(colour) ?? false;
              return (
                <button key={colour || "none"} type="button" role="checkbox" aria-checked={on} className={`mp-filter-swatch ${on ? "mp-on" : ""}`} title={colour === "" ? "No fill" : colour}
                  onClick={() => change({ colours: on ? (draft.colours ?? []).filter((item) => item !== colour) : [...(draft.colours ?? []), colour] })}>
                  <span className="mp-filter-chip" style={colour === "" ? undefined : { background: colour }} aria-hidden="true" />{colour === "" ? "No Fill" : ""}{on ? <i aria-hidden="true">✓</i> : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="mp-filter-conditions">
        <b className="mp-filter-kind">{kind === "number" ? "Σ " : kind === "date" ? "📅 " : "T "}{FILTER_TITLE[kind]}</b>
        {conditionRow("first")}
        {draft.first.op !== "" && (
          <>
            <div className="mp-filter-join" role="radiogroup" aria-label="Join the two conditions">
              <label><input type="radio" checked={draft.join === "and"} onChange={() => change({ join: "and" })} />And</label>
              <label><input type="radio" checked={draft.join === "or"} onChange={() => change({ join: "or" })} />Or</label>
            </div>
            {conditionRow("second")}
          </>
        )}
      </div>
      <div className="mp-filter-actions">
        <button type="button" className="mp-filter-apply" onClick={() => apply(columnKey, values, colours)}>✔ Apply</button>
        <button type="button" onClick={() => clear(columnKey)}>✖ Clear</button>
        <button type="button" onClick={() => setOpenFilter(null)}>Cancel</button>
      </div>
    </div>
  );
}
