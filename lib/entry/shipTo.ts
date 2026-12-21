import { Loader } from "../master-program/load";
import { formatDesktopDate, toInt, toText } from "../master-program/legacy";

/**
 * Ship To of an invoice (company parameter GST_SHIP_TO, in setup.party_para). The bill's party (ledger.code) is the Bill To and all
 * posting goes to it. The Ship To is kept in ledger_shipto, one row per bill, copied in full:
 *   A  the main party's own address (one address: the same as Bill To), P  another party's address, T  typed.
 */
export type ShipTo = Readonly<{
  mode: "A" | "P" | "T";
  /** The party the address was taken from (A: the bill's party, P: the other party, T: 0). */
  code: number;
  addressId: number;
  name: string;
  addr1: string;
  addr2: string;
  addr3: string;
  city: string;
  pin: string;
  stateId: number;
  stateName: string;
  /** The state's GST code (idopt_master opt_short, e.g. 27). */
  stateCode: string;
  gst: string;
  pan: string;
  phone: string;
}>;

type Row = Record<string, unknown>;
const field = Loader.field;
const text = (row: Row | undefined, name: string) => toText(field(row, name)).trim();
const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
const GST_FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const cut = (value: unknown, size: number) => String(value ?? "").trim().slice(0, size);

/** An account's name as printed: the part before " [" (the account help adds the city in brackets). */
const printName = (name: string) => (name.includes("[") ? name.slice(0, name.indexOf("[")).trim() : name.trim());

function fromAddress(row: Row | undefined, mode: "A" | "P", code: number, name: string): ShipTo {
  return {
    mode, code, addressId: toInt(field(row, "address_id")), name: printName(name),
    addr1: text(row, "address_1"), addr2: text(row, "address_2"), addr3: text(row, "address_3"), city: text(row, "city"), pin: text(row, "pin_code"),
    stateId: toInt(field(row, "state_id")), stateName: text(row, "opt_desc"), stateCode: text(row, "opt_short"),
    gst: text(row, "gst_no"), pan: text(row, "pan_no"), phone: text(row, "mobile_no") || text(row, "tel_no"),
  };
}

const ADDRESS_SQL = `SELECT a.*, o.opt_desc, o.opt_short FROM |sys.db|address a LEFT JOIN |sys.db|idopt_master o ON o.idopt_key = a.state_id WHERE a.code = $1 AND a.a_pos <> 'D'`;

/** Every address of a party, each as a Ship To. */
export async function shipAddresses(loader: Loader, code: number, mode: "A" | "P"): Promise<ShipTo[]> {
  const account = (await loader.readTable(`SELECT name FROM |sys.db|account WHERE code = $1 AND a_pos <> 'D'`, [code]))?.[0];
  if (!account) throw new Error("The party is not in the account master");
  const rows = (await loader.readTable(`${ADDRESS_SQL} ORDER BY a.address_id`, [code])) ?? [];
  return rows.map((row) => fromAddress(row, mode, code, text(account, "name")));
}

/** Parties other than the bill's party, found by a part of the name. */
export async function shipParties(loader: Loader, search: string, exclude: number): Promise<{ code: number; name: string; address: string }[]> {
  const like = `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const rows = (await loader.readTable(
    `SELECT account.code, account.name, d.address_1, d.address_2, d.address_3 FROM |sys.db|account account JOIN LATERAL (SELECT a.address_1, a.address_2, a.address_3 FROM |sys.db|address a WHERE a.code = account.code AND a.a_pos <> 'D' ORDER BY (a.address_id = 1) DESC, a.address_id LIMIT 1) d ON TRUE WHERE account.a_pos <> 'D' AND account.book = 2 AND account.code <> $2 AND account.name ILIKE $1 ORDER BY account.name LIMIT 60`, [like, exclude])) ?? [];
  return rows.map((row) => ({ code: toInt(field(row, "code")), name: text(row, "name"), address: [text(row, "address_1"), text(row, "address_2"), text(row, "address_3")].filter((part) => part !== "").join(", ") }));
}

/** The states a typed Ship To can take. */
export async function shipStates(loader: Loader): Promise<{ id: number; name: string; code: string }[]> {
  const rows = (await loader.readTable(`SELECT idopt_key, opt_desc, opt_short FROM |sys.db|idopt_master WHERE idopt_flag = 'ST' AND idopt_pos <> 'D' ORDER BY opt_desc`)) ?? [];
  return rows.map((row) => ({ id: toInt(field(row, "idopt_key")), name: text(row, "opt_desc"), code: text(row, "opt_short") }));
}

function fromSaved(row: Row | undefined): ShipTo | null {
  if (!row) return null;
  return {
    mode: text(row, "ship_mode") === "T" ? "T" : text(row, "ship_mode") === "P" ? "P" : "A", code: toInt(field(row, "ship_code")), addressId: toInt(field(row, "ship_address_id")), name: text(row, "ship_name"),
    addr1: text(row, "ship_addr1"), addr2: text(row, "ship_addr2"), addr3: text(row, "ship_addr3"), city: text(row, "ship_city"), pin: text(row, "ship_pin"),
    stateId: toInt(field(row, "ship_state_id")), stateName: text(row, "opt_desc"), stateCode: text(row, "opt_short"), gst: text(row, "ship_gst"), pan: text(row, "ship_pan"), phone: text(row, "ship_phone"),
  };
}

const SAVED_SQL = `SELECT s.*, o.opt_desc, o.opt_short FROM |sys.db|ledger_shipto s LEFT JOIN |sys.db|idopt_master o ON o.idopt_key = s.ship_state_id`;

/** The Ship To saved with a bill (null: none). */
export async function readShipTo(loader: Loader, ledKey: number): Promise<ShipTo | null> {
  if (!loader.session.flags.gstShipTo || ledKey <= 0) return null;
  return fromSaved((await loader.readTable(`${SAVED_SQL} WHERE s.led_id = $1 LIMIT 1`, [ledKey]))?.[0]);
}

/** The Ship To of several bills at once (a bill list, the e-invoice): by ledger key. */
export async function readShipToMany(loader: Loader, ledKeys: readonly number[]): Promise<Map<number, ShipTo>> {
  const out = new Map<number, ShipTo>();
  if (!loader.session.flags.gstShipTo || ledKeys.length === 0) return out;
  for (const row of (await loader.readTable(`${SAVED_SQL} WHERE s.led_id = ANY($1)`, [ledKeys])) ?? []) {
    const saved = fromSaved(row);
    if (saved) out.set(toInt(field(row, "led_id")), saved);
  }
  return out;
}

/** The Ship To typed earlier for a party (newest first, each once): the typed one is offered again on the next bill. */
export async function shipTypedBefore(loader: Loader, code: number): Promise<ShipTo[]> {
  const rows = (await loader.readTable(
    `${SAVED_SQL} WHERE s.bill_code = $1 AND s.ship_mode = 'T' AND s.shipto_key IN (SELECT MAX(shipto_key) FROM |sys.db|ledger_shipto WHERE bill_code = $1 AND ship_mode = 'T' GROUP BY LOWER(BTRIM(ship_name)), LOWER(BTRIM(COALESCE(ship_addr1, ''))), COALESCE(ship_gst, '')) ORDER BY s.shipto_key DESC LIMIT 20`, [code])) ?? [];
  return rows.map((row) => fromSaved(row)!);
}

/**
 * What the screen sent, checked and completed from the masters: an address taken from a party is read again from the party master (the client
 * cannot name another text); a typed one is checked (name, GSTIN format and its state).
 */
export async function checkShipTo(loader: Loader, input: unknown, billCode: number): Promise<ShipTo> {
  const raw = (input ?? {}) as Record<string, unknown>;
  const mode = raw.mode === "T" ? "T" : raw.mode === "P" ? "P" : "A";
  if (mode === "A" || mode === "P") {
    const code = mode === "A" ? billCode : toInt(raw.code);
    if (mode === "P" && (code <= 0 || code === billCode)) throw new Error("Ship To: choose a party other than the bill's party");
    const addressId = toInt(raw.addressId);
    const list = await shipAddresses(loader, code, mode);
    const chosen = list.find((item) => item.addressId === addressId) ?? (list.length === 1 ? list[0] : undefined);
    if (!chosen) throw new Error("Ship To: choose the address");
    return chosen;
  }
  const name = cut(raw.name, 100);
  if (name === "") throw new Error("Ship To: type the name");
  const stateId = toInt(raw.stateId);
  const state = (await shipStates(loader)).find((item) => item.id === stateId);
  if (!state) throw new Error("Ship To: choose the state");
  const gst = cut(raw.gst, 15).toUpperCase();
  if (gst !== "") {
    if (!GST_FORMAT.test(gst)) throw new Error("Ship To: the GST number is not in the GSTIN format");
    if (state.code !== "" && gst.slice(0, 2) !== state.code.padStart(2, "0")) throw new Error(`Ship To: the GST number starts with ${gst.slice(0, 2)}, not the state's code ${state.code}`);
  }
  const pin = cut(raw.pin, 10);
  if (pin !== "" && !/^\d{6}$/.test(pin)) throw new Error("Ship To: the pin code is six digits");
  const phone = cut(raw.phone, 30);
  if (phone !== "" && !/^\d{10}$/.test(phone)) throw new Error("Ship To: the mobile number is ten digits (or leave it blank)");
  return {
    mode: "T", code: 0, addressId: 0, name, addr1: cut(raw.addr1, 100), addr2: cut(raw.addr2, 100), addr3: cut(raw.addr3, 100), city: cut(raw.city, 50), pin,
    stateId, stateName: state.name, stateCode: state.code, gst, pan: cut(raw.pan, 10).toUpperCase(), phone,
  };
}

/** The plan's statements for a bill's Ship To: the old row (an edit) goes, the new one is written against @pkval_1 (the bill). */
export function shipToStatements(ship: ShipTo | null, billCode: number, userNo: number, now: Date, edit: boolean) {
  const statements: ({ kind: "sql"; sql: string; label: string } | { kind: "insert"; table: string; keyColumn: string; columns: string[]; values: string[]; label: string })[] = [];
  if (edit) statements.push({ kind: "sql", label: "old ship-to row", sql: "DELETE FROM |sys.db|ledger_shipto WHERE led_id = @pkval_1" });
  if (!ship) return statements;
  const pairs: [string, string][] = [
    ["led_id", "@pkval_1"], ["ship_mode", quote(ship.mode)], ["bill_code", String(billCode)], ["ship_code", ship.code > 0 ? String(ship.code) : "null"],
    ["ship_address_id", ship.addressId > 0 ? String(ship.addressId) : "null"], ["ship_name", quote(ship.name)], ["ship_addr1", quote(ship.addr1)], ["ship_addr2", quote(ship.addr2)],
    ["ship_addr3", quote(ship.addr3)], ["ship_city", quote(ship.city)], ["ship_pin", quote(ship.pin)], ["ship_state_id", ship.stateId > 0 ? String(ship.stateId) : "null"],
    ["ship_gst", quote(ship.gst)], ["ship_pan", quote(ship.pan)], ["ship_phone", quote(ship.phone)], ["user_id", String(userNo)],
    ["last_savedate", quote(formatDesktopDate(now))], ["last_savetime", quote(now.toTimeString().slice(0, 8))],
  ];
  statements.push({ kind: "insert", table: "ledger_shipto", keyColumn: "shipto_key", label: "ship-to row", columns: pairs.map(([column]) => column), values: pairs.map(([, value]) => value) });
  return statements;
}
