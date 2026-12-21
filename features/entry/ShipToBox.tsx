"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import type { ShipTo } from "../../lib/entry/shipTo";

/**
 * Ship To of an invoice (company parameter GST_SHIP_TO,). The bill's party stays the Bill To. The combo below the address box
 * chooses where the goods go: the main party itself (its own address; the choice is asked when it has several), another party
 * of the party master (its address asked when it has several), or a typed name and address with GST details.
 * What is chosen is shown in the box beside the address box; double-click it (or the button) to choose again.
 */
type Info = { own: ShipTo[]; typed: ShipTo[]; states: { id: number; name: string; code: string }[] };
type Mode = ShipTo["mode"];
type Dialog = null | { kind: "own" } | { kind: "parties"; picked?: { code: number; name: string; addresses: ShipTo[] } } | { kind: "type" };

const MODES: readonly { value: Mode; text: string }[] = [{ value: "A", text: "Same Party" }, { value: "P", text: "Other Party" }, { value: "T", text: "Type" }];
const EMPTY = { name: "", addr1: "", addr2: "", addr3: "", city: "", pin: "", stateId: "", gst: "", phone: "" };

const addressText = (item: ShipTo) => [item.addr1, item.addr2, item.addr3, [item.city, item.pin].filter(Boolean).join(" - ")].filter(Boolean).join(", ");

export function ShipToBox({ code, value, onChange, call, say, headingStyle, nameStyle, focusSignal, onDone, boxStyle, comboStyle, hold, quiet, partyName, top }: {
  /** The bill's party (0: none chosen yet). */
  code: number;
  value: ShipTo | null;
  onChange: (value: ShipTo | null) => void;
  call: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  say: (text: string, heading?: string) => unknown;
  /** The heading above the combo, the combo and the display box: placed by the screen. */
  headingStyle: CSSProperties;
  /** The box under the heading that shows the Ship To's name (like the party name box). */
  nameStyle: CSSProperties;
  /** Each increase asks for the keyboard (the party was just taken): the combo gets it once the Bill To address is settled. */
  focusSignal: number;
  /** The Ship To is settled (chosen from a window, or Enter on the combo): the keyboard goes on to the product grid. */
  onDone: () => void;
  boxStyle: CSSProperties;
  comboStyle: CSSProperties;
  /** The bill's party is still being asked for its Bill To address: the Ship To waits for it. */
  hold: boolean;
  /** Where the windows open: under the address boxes. */
  top: number;
  /** An entry opened from Find / Edit: a bill saved without a Ship To takes the party's first address without asking. */
  quiet: boolean;
  /** The bill's party name, for the window headings. */
  partyName: string;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  /** The combo's choice while a dialog is open (it goes back to the saved one when the dialog is cancelled). */
  const [asked, setAsked] = useState<Mode | null>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const hasValue = value !== null;
  const infoFor = useRef(0);
  const select = useRef<HTMLSelectElement>(null);
  /** A key (arrow, letter) is moving the combo: the choice is only shown until Enter / Tab leaves the combo; a mouse pick opens its window at once. */
  const keying = useRef(false);
  /** The choice the arrow keys stopped on (the select's own value is put back by the page between keys). */
  const keyed = useRef<Mode | null>(null);
  const wantFocus = useRef(false);
  const lastSignal = useRef(0);

  // The party's own addresses (and what was typed for it before): read when the party changes; a bill without a Ship To starts as the party itself.
  useEffect(() => {
    if (code <= 0) { infoFor.current = 0; setInfo(null); if (latest.current.value) latest.current.onChange(null); return; }
    if (hasValue && infoFor.current === code) return;
    let cancelled = false;
    call<Info>("ship-info", { code }).then((reply) => {
      if (cancelled) return;
      infoFor.current = code;
      setInfo(reply);
    }).catch((error: unknown) => { if (!cancelled) void say(error instanceof Error ? error.message : String(error), "Ship To"); });
    return () => { cancelled = true; };
  }, [code, hasValue, call, say]);

  // A bill without a Ship To starts as the party itself: its one address, or the address asked for when it has several (after the Bill To address).
  useEffect(() => {
    if (!info || hold || code <= 0 || infoFor.current !== code || latest.current.value || dialog) return;
    void quiet;
    latest.current.onChange(info.own[0] ?? null);
  }, [info, hold, code, hasValue, dialog]);

  // The keyboard comes to the combo after the party (and its Bill To address) is taken.
  useEffect(() => {
    if (focusSignal !== lastSignal.current) { lastSignal.current = focusSignal; wantFocus.current = focusSignal > 0; }
    if (wantFocus.current && info && !hold && !dialog && infoFor.current === code) { wantFocus.current = false; setTimeout(() => select.current?.focus(), 0); }
  }, [focusSignal, info, hold, dialog, code]);

  const mode: Mode = asked ?? value?.mode ?? "A";
  const close = () => { setDialog(null); setAsked(null); };
  const take = (item: ShipTo) => { onChange(item); close(); onDone(); };

  const choose = (next: Mode, enter = false) => {
    if (code <= 0 || !info) return;
    setAsked(next);
    if (next === "A") { if (info.own.length > 1) setDialog({ kind: "own" }); else { onChange(info.own[0] ?? null); close(); if (enter) onDone(); } }
    else if (next === "P") setDialog({ kind: "parties" });
    else setDialog({ kind: "type" });
  };
  const again = () => { if (value) choose(value.mode); };

  return (
    <>
      <span className="ent-label ent-compulsory" style={headingStyle}>Ship To</span>
      <span className="ent-box ent-box-TB" style={nameStyle}><input readOnly tabIndex={-1} value={value?.name ?? ""} aria-label="Ship To name" /></span>
      <div className="ent-address ent-shipbox" style={boxStyle} onDoubleClick={again} title="Double-click to choose the Ship To again" aria-label="Ship To">
        {value && (
          <>
            {[value.addr1, value.addr2, value.addr3, [value.city, value.pin].filter(Boolean).join(" - ")].filter(Boolean).map((line, index) => <div key={index}>{line}</div>)}
            {value.stateName && <div>{value.stateName}{value.stateCode ? ` (${value.stateCode})` : ""}</div>}
            {value.gst && <div>GST: {value.gst}</div>}
            {value.phone && <div>Mobile: {value.phone}</div>}
          </>
        )}
      </div>
      <select ref={select} className="ent-shipmode" style={comboStyle} value={mode} disabled={code <= 0 || !info} aria-label="Ship To choice"
        onChange={(event) => { if (keying.current) { keyed.current = event.target.value as Mode; setAsked(event.target.value as Mode); } else choose(event.target.value as Mode); }}
        onBlur={() => { if (!dialog) setTimeout(() => { if (document.activeElement !== select.current) { setAsked(null); keyed.current = null; } }, 80); }}
        onKeyUp={() => { keying.current = false; }}
        onKeyDown={(event) => {
          if (event.key === "F4") { event.preventDefault(); event.stopPropagation(); try { event.currentTarget.showPicker(); } catch { /* the list could not open */ } return; }
          if ((event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) && !dialog) { event.preventDefault(); event.stopPropagation(); keying.current = false; const picked = keyed.current ?? (event.currentTarget.value as Mode); keyed.current = null; choose(picked, true); }
          else if (event.key !== "Tab" && event.key !== "Shift") keying.current = true;
        }}>
        {MODES.map((item) => <option key={item.value} value={item.value}>{item.text}</option>)}
      </select>
      {dialog && info && (
        <div className="ent-ship-back" style={{ paddingTop: dialog.kind === "type" ? 8 : top + 2 }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
          {dialog.kind === "own" && <AddressList title={`SHIP TO · choose the address of ${partyName}`} rows={info.own} currentId={value?.mode === "A" ? value.addressId : undefined} onChoose={take} onCancel={close} />}
          {dialog.kind === "parties" && !dialog.picked && (
            <PartyList code={code} current={value?.mode === "P" ? { code: value.code, name: value.name } : null} call={call} say={say} onCancel={close}
              onPick={(picked) => (picked.addresses.length === 1 ? take(picked.addresses[0]) : setDialog({ kind: "parties", picked }))} />
          )}
          {dialog.kind === "parties" && dialog.picked && <AddressList title={`SHIP TO · choose the address of ${dialog.picked.name}`} rows={dialog.picked.addresses} currentId={value?.mode === "P" && value.code === dialog.picked.code ? value.addressId : undefined} onChoose={take} onCancel={close} />}
          {dialog.kind === "type" && <TypeForm info={info} current={value?.mode === "T" ? value : null} onOk={take} onCancel={close} say={say} />}
        </div>
      )}
    </>
  );
}

function AddressList({ title, rows, currentId, onChoose, onCancel }: { title: string; rows: ShipTo[]; /** The address chosen last: the cursor starts on it. */ currentId?: number; onChoose: (item: ShipTo) => void; onCancel: () => void }) {
  const [find, setFind] = useState("");
  const shown = find.trim() === "" ? rows : rows.filter((row) => `${addressText(row)} ${row.gst}`.toLowerCase().includes(find.trim().toLowerCase()));
  const [at, setAt] = useState(Math.max(0, rows.findIndex((row) => row.addressId === currentId)));
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { (rows.length > 1 ? search.current : box.current)?.focus(); }, [rows.length]);
  const choose = (row: ShipTo | undefined) => { if (row) onChoose(row); };
  return (
    <div className="ent-ship-panel" ref={box} tabIndex={0} role="dialog" aria-label={title}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); setAt((now) => Math.min(shown.length - 1, now + 1)); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setAt((now) => Math.max(0, now - 1)); }
        else if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); choose(shown[at]); }
      }}>
      <div className="ent-ship-title">{title}</div>
      {rows.length > 1 && <input ref={search} className="ent-ship-search" value={find} placeholder="Type to search the address…" aria-label="Search address" onChange={(event) => { setFind(event.target.value); setAt(0); }} />}
      <div className="ent-ship-list">
        {shown.map((row, index) => (
          <div key={row.addressId} className={`ent-ship-row ${index === at ? "ent-ship-on" : ""}`} onClick={() => setAt(index)} onDoubleClick={() => choose(row)}>
            {row.addressId === currentId ? "✔ " : ""}{addressText(row) || "(no address)"}{row.gst ? ` · GST ${row.gst}` : ""}
          </div>
        ))}
      </div>
      <div className="ent-ship-actions">
        <button type="button" className="mp-btn mp-btn-blue" onClick={() => choose(shown[at])}>OK</button>
        <button type="button" className="mp-btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function PartyList({ code, current, call, say, onPick, onCancel }: {
  code: number;
  /** The party chosen last: listed first and under the cursor. */
  current: { code: number; name: string } | null;
  call: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  say: (text: string, heading?: string) => unknown;
  onPick: (picked: { code: number; name: string; addresses: ShipTo[] }) => void;
  onCancel: () => void;
}) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<{ code: number; name: string; address: string }[]>([]);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const last = useRef(current);
  const lastCode = current?.code ?? 0;
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const current = last.current;
    let cancelled = false;
    const timer = setTimeout(() => {
      call<{ parties: { code: number; name: string; address: string }[] }>("ship-parties", { search, exclude: code }).then((reply) => { if (!cancelled) { const list = current && search.trim() === "" && !reply.parties.some((row) => row.code === current.code) ? [{ ...current, address: "" }, ...reply.parties] : reply.parties; setRows(list); setAt(Math.max(0, list.findIndex((row) => current !== null && row.code === current.code))); } })
        .catch((error: unknown) => { if (!cancelled) void say(error instanceof Error ? error.message : String(error), "Ship To"); });
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, code, lastCode, call, say]);
  const pick = async (row: { code: number; name: string; address: string } | undefined) => {
    if (!row) return;
    try {
      const reply = await call<{ addresses: ShipTo[] }>("ship-party", { code: row.code });
      if (reply.addresses.length === 0) { void say("The party has no address", "Ship To"); return; }
      onPick({ code: row.code, name: row.name, addresses: reply.addresses });
    } catch (error) {
      void say(error instanceof Error ? error.message : String(error), "Ship To");
    }
  };
  return (
    <div className="ent-ship-panel ent-ship-wide" role="dialog" aria-label="Ship To: choose the party">
      <div className="ent-ship-title">Ship To: choose a party other than the bill&apos;s party</div>
      <div className="ent-ship-two ent-ship-headrow"><span>Party Name</span><span>Address</span></div>
      <input ref={input} className="ent-ship-search" value={search} placeholder="Type part of the party name…" aria-label="Search party"
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setAt((now) => Math.min(rows.length - 1, now + 1)); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setAt((now) => Math.max(0, now - 1)); }
          else if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void pick(rows[at]); }
        }} />
      <div className="ent-ship-list">
        {rows.map((row, index) => <div key={row.code} className={`ent-ship-row ent-ship-two ${index === at ? "ent-ship-on" : ""}`} onClick={() => setAt(index)} onDoubleClick={() => void pick(row)}><span>{row.name}</span><span>{row.address}</span></div>)}
        {rows.length === 0 && <div className="ent-ship-row">No party found</div>}
      </div>
      <div className="ent-ship-actions">
        <button type="button" className="mp-btn mp-btn-blue" onClick={() => void pick(rows[at])}>OK</button>
        <button type="button" className="mp-btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function TypeForm({ info, current, onOk, onCancel, say }: {
  info: Info;
  current: ShipTo | null;
  onOk: (item: ShipTo) => void;
  onCancel: () => void;
  say: (text: string, heading?: string) => unknown;
}) {
  const fill = (item: ShipTo) => ({ name: item.name, addr1: item.addr1, addr2: item.addr2, addr3: item.addr3, city: item.city, pin: item.pin, stateId: item.stateId > 0 ? String(item.stateId) : "", gst: item.gst, phone: item.phone });
  const [form, setForm] = useState(current ? fill(current) : EMPTY);
  const first = useRef<HTMLInputElement>(null);
  const okButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const set = (name: keyof typeof EMPTY, text: string) => setForm((now) => ({ ...now, [name]: text }));
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const name = form.name.trim();
    if (name === "") { void say("Type the name", "Ship To"); return; }
    const state = info.states.find((item) => String(item.id) === form.stateId);
    if (!state) { void say("Choose the state", "Ship To"); return; }
    const gst = form.gst.trim().toUpperCase();
    if (gst !== "" && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst)) { void say("The GST number is not in the GSTIN format", "Ship To"); return; }
    if (gst !== "" && state.code !== "" && gst.slice(0, 2) !== state.code.padStart(2, "0")) { void say(`The GST number starts with ${gst.slice(0, 2)}, not the state's code ${state.code}`, "Ship To"); return; }
    if (form.pin.trim() !== "" && !/^\d{6}$/.test(form.pin.trim())) { void say("The pin code is six digits", "Ship To"); return; }
    if (form.phone.trim() !== "" && !/^\d{10}$/.test(form.phone.trim())) { void say("The mobile number is ten digits (or leave it blank)", "Ship To"); return; }
    onOk({ mode: "T", code: 0, addressId: 0, name, addr1: form.addr1.trim(), addr2: form.addr2.trim(), addr3: form.addr3.trim(), city: form.city.trim(), pin: form.pin.trim(), stateId: state.id, stateName: state.name, stateCode: state.code, gst, pan: "", phone: form.phone.trim() });
  };
  const text = (label: string, name: keyof typeof EMPTY, extra: { required?: boolean; max: number; ref?: boolean; last?: boolean }) => (
    <label className="ent-ship-field">
      <span>{label}{extra.required ? " *" : ""}</span>
      <input ref={extra.ref ? first : undefined} value={form[name]} maxLength={extra.max} onKeyDown={extra.last ? (event) => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); okButton.current?.focus(); } } : undefined} onChange={(event) => set(name, name === "gst" ? event.target.value.toUpperCase() : event.target.value)} />
    </label>
  );
  return (
    <form className="ent-ship-panel" onSubmit={submit} role="dialog" aria-label="Ship To: type the name and address">
      <div className="ent-ship-title">Ship To: type the name and address</div>
      {info.typed.length > 0 && (
        <label className="ent-ship-field">
          <span>Typed before</span>
          <select value="" onChange={(event) => { const item = info.typed[Number(event.target.value)]; if (item) setForm(fill(item)); }}>
            <option value="">Choose to fill from an earlier Ship To…</option>
            {info.typed.map((item, index) => <option key={index} value={index}>{item.name} · {addressText(item)}</option>)}
          </select>
        </label>
      )}
      {text("Name", "name", { required: true, max: 100, ref: true })}
      {text("Address 1", "addr1", { max: 100 })}
      {text("Address 2", "addr2", { max: 100 })}
      {text("Address 3", "addr3", { max: 100 })}
      {text("City", "city", { max: 50 })}
      {text("Pin Code", "pin", { max: 6 })}
      <label className="ent-ship-field">
        <span>State *</span>
        <select value={form.stateId} onChange={(event) => set("stateId", event.target.value)}>
          <option value="">Choose the state…</option>
          {info.states.map((item) => <option key={item.id} value={item.id}>{item.name}{item.code ? ` (${item.code})` : ""}</option>)}
        </select>
      </label>
      {text("GST No.", "gst", { max: 15 })}
      {text("Mobile", "phone", { max: 10, last: true })}
      <div className="ent-ship-actions">
        <button type="submit" ref={okButton} className="mp-btn mp-btn-blue">OK</button>
        <button type="button" className="mp-btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
