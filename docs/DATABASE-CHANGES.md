# Database and parameter changes (web software)

Notebook of every database structure, setup-data and parameter change made for the web software, so another server or a future change can be done the same way.
State is as found on the development server on 2026-12-15. "Live" means written straight into a database and **not in git**: it has to be redone on every other server.

## 0. How the databases are laid out (read first)

| Schema | What it is | Changed how |
|---|---|---|
| `smart_setup` | Screen / menu / report definitions shared by all companies (`program_top`, `program_body`, `query_table`, `menumaster`, `entry_*`, `report_*`, `database_keys`) | Live edits (scripts in `.scratch/`, not git) or a `db/` SQL script |
| `smart_system` | Companies, years, users, `setup` row (`menu_para`), `tree_level`, `report_saved_view` | SQL script / live |
| `<company>` e.g. `rishabh_plastic27` | One company-year: accounts, products, entries, addon tables, `setup` (`item_para`, `party_para` ...) | SQL script, run on **every** company schema |
| `smart_web` | Tables of the web app only: schedules, popup messages, chat | `db/migrations/0003` to `0006` |
| `smart_web_jobs` | pg-boss job queue, created by pg-boss itself on first start | automatic |
| `web_auth`, `web_menu`, `web_report` | Login, menu favourites, report mail: created by the app on first use (`lib/auth/schema.ts`, `lib/menu-favourites/store.ts`, `lib/report-mail/store.ts`) | automatic |

Company schemas on the development server: `rishabh_plastic26`, `rishabh_plastic27`, `rishabh_plastic27_old` (plus `_biglog`, `_image`).

Parameters (comma-terminated words, matched with "contains"):

| Where | Parameter | Effect |
|---|---|---|
| `smart_system.setup.menu_para` | `PAYROLL,` | Shows the PAYROLL top menu |
| `<company>.setup.item_para` | `PROD_CHILD_PARENT,` | Product master shows the "Under Parent" column (TX PRODUCT) |
| `<company>.addon_fld.fiel_err` | `TREE,` | Addon field is a tree (parent / level) |
| | `CHANGE_SAVE,` | Value changes of the addon are written to `addon_change` |
| | `SALE_TRG,` / `RECP_TRG,` / `PROD_TRG,` | Addon can be a sales / collection / product target group |
| `.env.local` | `SMARTWINFA_ENTRY_SAVE_COMMIT=true` | Entry screens may really write (payroll Mode A journal uses it) |

Rule for any new change: write it as an idempotent script (`IF NOT EXISTS`, "run more than once is safe"), put it under `db/company/` (company schemas) or `db/migrations/` (web schemas), and add a line here.

---

## 1. Payroll (built 2026-11-24, commit fd497b7)

**Scope:** company schemas, tables prefixed `pay_`. Staff are never copied: `pay_staff_profile.code` is `account.code`.

**Script / how to apply:** versioned steps in `lib/payroll/schema.ts` (`PAYROLL_STEPS`, now version 5), applied by
`node --experimental-strip-types scripts/payroll-setup.mts` (`--dry-run` rolls back, `--schema <name>`, `--activate` adds `PAYROLL,` to `smart_system.setup.menu_para`, `--no-menu`).
Run after the software is updated and after a company is created or restored. The web screens also create a company's tables on first use. The script refuses a schema without `account`, `ac_balance`, `ledger`.
Applied 2026-11-24 to `rishabh_plastic26`, `rishabh_plastic27`, `rishabh_plastic27_old` (13 `pay_*` tables each, checked 2026-12-15).

| Version | Tables / columns |
|---|---|
| 1 | `pay_setup` (one row: journal mode A/B/AB, salary expense account, days basis, PF / ESI / PT percentages and ceilings), `pay_component` (pay heads, E earning / D deduction, F fixed / P percent of BASIC; seeds BASIC, HRA, ALLOWANCE, OTHER DEDUCTION), `pay_staff_profile` (PK `code` -> `account.code`; bank, PAN, PF/UAN/ESI no, pf_on/esi_on/pt_on), `pay_salary_structure` (amount by component from `effective_from`) |
| 2 | `pay_period` (year + month unique, status O open / P processed / L locked), `pay_attendance`, `pay_slip` (unique period + code), `pay_slip_line` |
| 3 | `pay_voucher_tag` (points at `ledger.led_key`, kinds SAL/PAY/ADV/REC/OTH; sum of tags on a line may not pass the line; reversed tags kept) |
| 4 | `pay_slip.jv_mode` (A payroll made the journal, B existing line mapped), `pay_slip.jv_doc` |
| 5 | `pay_loan`, `pay_loan_deduct` |
| all | `pay_schema_version` records applied versions |

**Setup data (live, shared `smart_setup.menumaster`):** top menu `&PAYROLL` (menuid 655) with 14 children (656-669, incl. Setup, Components, Staff Profile, Attendance, Process, Register, Payslip, Voucher Tagging, Pending Salary, Salary Journal, Advance and Loans, Bank Transfer Sheet, PF/ESI/PT Statement, Untagged Vouchers); `actionmenu` values `PAYROLL_*`. Menu shows only while `menu_para` has `PAYROLL,` (now set on this server). The desktop also lists these rows (no desktop screen behind them).

**Other servers:** run the script for every company schema, then `--activate`. Open items (see `docs/PENDING-WORK.md`): never browser-tested, Mode A real posting never run, no unlink of a deleted journal.

---

## 2. Target (Sales Target master and Target report, 2026-12-10 / 12-11)

**Table:** existing `<company>.target` (no new table). Old monthly rows have `trg_recid` NULL (master 43 / report 152 old options). New yearly rows use `trg_recid`:
`AC` account, `SA` account sales addon, `CA` account collection addon, `PR` product, `PA` product addon; fields: `trg_accode`, `trg_aaofld`/`trg_aaocode` (account addon field/value), `trg_pcode`, `trg_paofld`/`trg_paocode`, total `trg_value`, `trg_visit`, `trg_qty`, `trguom_id`, `trg_from`/`trg_upto` (= accounting year), `year_id`, `trg_perc1..12` (April..March share). Development server rows: 69 old, 1 SA, 3 PA.

**Parameters:** which addon feeds which group is set on the addon field, `addon_fld.fiel_err`: `SALE_TRG,` (Sales Man), `RECP_TRG,` (RSM, collection), `PROD_TRG,` (Product Class). Several tagged addons: the first is listed; none: message "No Addon found...".

**Setup data (live):**
- Program 45 `MASTER_SALES_ADDON_TARGET`, menu "Sa&les Target" (menuid 537, parent 496) rewritten for the yearly rows; first combo Account / Account Sales Addon / Account Collection Addon / Product / Product Addon. Backup of the old rows: `.scratch/backup-program-45-2026-12-10.json`.
- `query_table`: `ADDON_MASTER_LIST_TARGET` (key 125), `ADDON_MASTER_LIST_TARGET_P` (key 231) - the real addon names for the Group list.
- Report 152 (menu `REPORT_TARGET`, menuid 210): group list rows in `report_controlval`; widths in setup (commit 9be4735). Code: `lib/report/reportStandard.ts` `targetYearly`; report 152 now ignores `trg_recid` rows of the old format and the old options "Sales With Expense", "Group Wise" still read the old monthly rows.

**Not done:** quantity / visit targets vs actual; month % not checked to total 100.

---

## 3. Budget (2026-12-08 / 12-09)

**Rule (user):** no month-wise budget entry. The yearly budget on the account master is divided by 12 and counted for each month of the report dates. **No new table** (`account.budget`, `budget_perc`, `budget_flag` already exist).

**Setup data (live, not git):** `smart_setup.program_body` key 475 (Account `BUDGET_FLAG`): `status_against_fld` and `enable_for` set NULL (were `ent_frame` / `(IN)O`) so General Ledger accounts can take budgets. Backup / restore SQL: `.scratch/backup-program_body-475-2026-12-08.sql` (redo on other servers).

**Web-only (in code, `lib/report/setup.ts`, no database change):** report 42 (menu Analysis Rep. > Budget, `REPORT_BUDGET`, menuid 285): first combo "Budget For" gets a third choice EXPENSE (book 1, Balance Sheet codes 01-04); Format "Month Wise" with blue / red % over / under.

**Addon history (same days, commit 1227210):** `addon_change` (`ac_code`, `prod_id`, `old_addonkey`, `new_addonkey`, `effective_date`, `sub_code`) is written when an addon marked `CHANGE_SAVE,` changes on an Account (program 14) or Product (program 8) save. Table exists only in `rishabh_plastic26/27`. Master "Addon Change" (setup only): `menumaster` key 689, menuid 670, `MD_ADDON_CHANGE`, `program_top` 53 `MASTER_ADDON_CHANGE`, `program_body` 1366-1374, `database_keys` row for ADDON_CHANGE.

**Not done:** product budget, revision record, entry-time warning; many accounts carry yearly budget 1.00.

---

## 4. Tree addon (2026-12-14, merged to main c72b063)

**Script:** `db/company/addon-tree.sql` - run once on **every database server**; safe to repeat. It does:
1. `smart_system.tree_level (level_id, field_name, level_no, level_name)`, unique (field_name, level_no); seeds Area: 1 Zone, 2 State, 3 City.
2. In every company schema that has `addon_sub` and `addon_change`: `addon_sub.parent_id integer`, `addon_sub.level_id integer`, index `ix_addon_sub_parent`, `addon_change.sub_code integer` (the moved value; old/new addonkey = old/new parent).
3. `smart_setup.program_body` rows for program 2 (`MASTER_ADDON_SUB`): `LEVEL_ID`, `PARENT_ID` (shown only for tree fields) and hidden helper `FIEL_TREE`; existing orders shifted by 2 from position 5; `program_top.add_defavalue_query` extended.
4. `smart_setup.query_table`: `TREE_LEVEL_LIST` (232), `TREE_PARENT_LIST` (233), `ADDON_TREE_FIELD` (234).
5. Program 55 `MASTER_TREE_LEVEL` (Tree Level Master): `program_top` 55, its `program_body` rows, `database_keys` TREE_LEVEL, menu `&Tree Level Master` (`MD_TREE_LEVEL`) beside Addon Change.

**Parameter:** the addon field's `fiel_err` contains `TREE,` (Area = `TREE,CHANGE_SAVE,`, rishabh_plastic27 only, filled Zone/State/City).
**Rules:** one parent per value, same field, no loops; value with live children (`sub_pos` not 'D') can't be deleted; level in use can't be deleted; ticking a parent in a report covers all children (not report 152) with subtotals by level (`lib/report/treeLevels.ts`); blanks show as "(No <addon>)".
**Not done:** year / company transfer does not carry `parent_id` / `level_id`; pickers don't show the tree path.

**Note for update (2026-12-17):** `smart_system.tree_level.field_name` now holds the addon field's **DATA NAME** (`addon_fld.fiel_save`, upper case: "AREA"), not its `fiel_name`, because the name can be edited in the Addon Field master and the data name cannot. Used by `TREE_LEVEL_LIST`, `lib/report/treeLevels.ts`, program 55 (`update_where`, FIELD_NAME saved with the new sys value `sys.firstcombodataname`). `addon-tree.sql` seeds it that way; `addon-priority.sql` converts an existing server.

### 4b. Addon Priority Level (2026-12-17, uncommitted)

**Script:** `db/company/addon-priority.sql` (after addon-tree.sql, every server, safe to repeat):
1. Every company schema: `addon_fld.fiel_priority varchar(1)` ('Y' = the field uses priority levels) and `addon_sub.priority_level integer` (blank = none).
2. Program 1 `MASTER_ADDON_FIELD`: last column "PRIORITY LEVEL REQ" Yes / No (FIEL_PRIORITY, default No).
3. Program 2 `MASTER_ADDON_SUB`: column "PRIORITY LEVEL" (PRIORITY_LEVEL) before SHORT NAME, shown only when the field is marked; whole number, positive only (field_type I: no calculator), may be blank (saved as null); hidden helper FIEL_PRIORITY; `program_top.add_defavalue_query` extended; later orders shifted by 1.
4. Converts `tree_level.field_name` to the data name (see the note above).
**Entry:** the values of a marked field are listed by Priority Level (blank last) then name (`lib/entry/addonOrder.ts`, used by the invoice addon lists and the product help filter). Other fields keep name order. Master lists / reports are unchanged.
**Not done:** year / company transfer does not carry `priority_level`.

---

## 5. Parent / child field in the Product master (2026-12-15, uncommitted)

**No new column and no new table.** The existing `product_master.txprod_id` (the "TX PRODUCT" column) is used as the parent. A product that is its own parent (or empty / 0) is a main product; a product whose `txprod_id` is another product is a child. (`product_master.parent_id` exists but stays unused: all NULL.)

**Parameter:** `<company>.setup.item_para` contains `PROD_CHILD_PARENT,` (set on rishabh_plastic27: `IVATDEFA,PACKCALC,PGFILT,FACTHIDE,PROD_CHILD_PARENT,`). Without it (and outside licences 28/30/51/68/75) the column is hidden (`load.ts` hide list `-TX PRODUCT,`).

**Setup data (live):**
- `smart_setup.program_body` key 1103 (program 8 `MASTER_PRODUCT`, `TXPROD_ID`): heading `Under Parent` (label / grid / report / short), `update_grid_width` 300 (was 150), `combo_with_blank` true (first "(blank)" saves NULL), `value_compulsory` false, `combo_query` = `PRODUCT_MASTER_PARENT_LIST` (was `PRODUCT_MASTER_TX_LIST`).
- `smart_setup.query_table` key 235 `PRODUCT_MASTER_PARENT_LIST`: active products with `txprod_id` empty or = own key, ordered by `prod_desc`.
- A first attempt added a `PARENT_ID` row (program_body 1431); it was deleted.
- Undo: restore key 1103 values above (`TX PRODUCT`, 150, blank off, compulsory true, `PRODUCT_MASTER_TX_LIST`) and delete query 235.

**Code rules:** parent with a live child (`prod_pos` <> 'D') can't be deleted (grid check and at save); a parent can't be a child itself; a product with children can't be put under another product; blank on a new product saves NULL (`lib/master-program/addon-tree.ts`, `events.ts`, `save.ts`).
**Not built:** `PARENT_STK,` stock check (planned in `item_para`), parent stock / rate display parameters, parent-change log in biglog, transfer of `txprod_id` between years.

**Round 2 (2026-12-16): combined stock, position, popularity.** Same parameter `PROD_CHILD_PARENT,`; no new table.
- Child can't be a parent: the "Under Parent" list shows only products with `txprod_id` empty or own key, and the save refuses a parent that is itself a child. A parent can have many children.
- Invoice entry: two virtual columns after Stock - 2, `stock_comb` "Combined Stock" and `prod_family` "Position" (Parent / Child / None). Setup rows (live): `smart_setup.entry_grid_body` keys 1961 and 1962, copied from the Stock - 2 row (key 26, `entry_control_id` 10, same `field_add_order` 18, so they sort right after it by key). Not saved, not shown unless the company has the parameter (`lib/entry/invoice.ts` hides them). Combined stock = Stock - 1 (`prod_balance.clsg_pcs`, `prec_flag='RP'`) summed over the parent and its live children. Code: `lib/entry/products.ts` `productFamily`.
- Stock report (menu Inventory > Stock Summary / "Stock Reports", report 17, format SUMMARY): three columns after CLSG QTY and UOM: COMBINED STOCK, POSITION, POPULARITY %. No database change, added in code (`lib/report/productFamily.ts`, called from `reportCombine.ts`). Combined stock sums the family members the report lists (a ticked-product filter hides the others); popularity (parent and children, blank for None) = closing quantity as a percentage of the family's combined closing stock; a family totals 100.00. Stock report Summary also has a virtual option "Parent-Childwise group summary" (code only, no setup row; shown with PROD_CHILD_PARENT, and the Summary format): rows are grouped by parent family with a subtotal for each, parent first, products with no parent last under "(No Parent)". Quantities are in each product's own first report unit.
- Undo: `delete from smart_setup.entry_grid_body where entry_grid_body_key in (1961,1962)`.

---

## 6. Similar / Alternate Product (2026-12-15, uncommitted; setup rows live)

**Table (unchanged):** `<company>.prod_subsitude (prod_sub_key, parent_prod_id, sub_prod_id, prod_sub)`; empty in all three schemas. Screen = Small Entry 51 `PROD_SUBSITUDE`; report `CHK_PRODSIMILIAR` reads it. An "Alternate Product" tree addon was tried and removed again (addon_fld key 125 and `key_altprod` / `txt_altprod` columns deleted).

**Setup data (live, shared) for entry 51:**
- `entry_properties`: `first_label_caption` 'Main Product' (was "product parent"), `entry_caption` 'Similar/Alternate Product' (was `PROD_SUBSITUDE`), `entry_status_head` 'ENTRY : SIMILAR/ALTERNATE PRODUCT' (was 'ENTRY : PRODUCT SUBSITUDE').
- `menumaster.menutext` '&Similar/Alternate Product' (`MP_SIMILLIAR_PRODUCT`; the report menu "Similliar &Product Stock" spelling was not changed).
- `entry_grid_body`: item column heads 'Select Similar / Alternate Product', `update_grid_width` 455 (was 350); Tick column heads 'Link to Main', width 110 (was 68).
- Backups: `.scratch/backup-similar-product-setup.json`, `.scratch/backup-similar-names.json` (menu / grid / label before the five changes).

**Code (no database):** grid column filter applies the typed text on Apply (`features/grid/ColumnFilter.tsx`, shared by all grids); rows with Link to Main = Yes shown green (`SmallEntry.tsx` `linkedToMain`, `globals.css` `.se-linked`); long dropdown lists draw only visible rows (`features/grid/GridCombo.tsx`). Committed c2b7d1d on `pc1-dec-15-similar-product-changes` (not merged).

---

## 7. Internal chat (2026-12-11 / 12-14)

**Migrations:** `db/migrations/0005_smart_web_chat.sql`, `0006_smart_web_chat_transfer.sql` (run in order after 0003 / 0004). `user_no` = `smart_system.user_master.user_no`, no foreign key.
- `smart_web.chat_message (message_id, sender_user_no, recipient_user_no, body 1-2000 chars, created_at, read_at)`; sender <> recipient; indexes pair and unread.
- `smart_web.chat_presence (user_no PK, last_seen)` - who has the app open.
- `smart_web.chat_signal (signal_id, from_user_no, to_user_no, transfer_id, kind offer/answer/decline/cancel, payload jsonb, created_at)` - connection messages for direct browser-to-browser file transfer. Files are never stored or passed through the server.
- Menu: UTILITY > `&Messages` (menuid 674, `actionmenu` CHAT, parent 563). Code: `lib/chat/`.
- Popup messages (`0004`): `smart_web.notification (notification_id, user_no, title, message, created_at, delivered_at)`, partial index on undelivered rows; written by the scheduler job `showPopupMessage`.

---

## 8. Scheduler (2026-12-11)

**Migration:** `db/migrations/0003_smart_web_schedules.sql`: schema `smart_web`, `smart_web.user_schedule (schedule_id, user_no, job_type, cron, time_zone default 'Asia/Kolkata', parameters jsonb, enabled, created_by_user_no, created_at, updated_at)`, index on `user_no`.
**Queue:** pg-boss keeps its own tables in schema `smart_web_jobs`, created on first start; queue name `user-schedule`. The engine (`lib/scheduler/engine.ts`, Node process only) matches pg-boss to the enabled rows of `user_schedule` every 60 seconds.
**Job types:** `lib/scheduler/jobTypes.ts` (now one: popup message, `jobs/showPopupMessage.ts`); add a job type there, no database change.
**Menu:** UTILITY > `&My Schedules` (menuid 672, `actionmenu` SCHEDULER, parent 563).
**Separate older feature:** report mail uses its own schema `web_report` (schedule, job, allowed_recipient, mailer_state; `lib/report-mail/store.ts`) and `smart_system.report_saved_view`.

## 9. Invoice "Bill Description" column (2026-12-17, uncommitted)

**Parameter:** `<company>.setup.prn_para` contains `PRN_DESC,` (added to rishabh_plastic27 only). Without it the column is hidden and saving is unchanged.
**Script:** `db/company/print-description.sql` (once per server): `smart_setup.entry_grid_body` row `prn_desc` ("Bill Description", entry_control 10 / properties 1, order 19 just before Prod Desc, later orders +1; key 1963 here).
**Behaviour:** a product pick fills the cell with the product's own description; the operator may type anything, choose "(blank)" or pick any product description from the list (Alt+Down / F4; first entry "Typing"). Saved in `prod_ledger.il_prodcd` only (blank too); `il_billdesc` keeps the product's own description as before; opened back from `il_prodcd`. Also `prod_ledger.print_desc varchar(10)` (added to every company schema by the same script; null when PRN_DESC, is absent): `type` = typed or the Typing option, `blank` = blank option / emptied, otherwise the key of the product whose description was picked (a product's own default description stores its own key). Code: `lib/entry/save.ts` (runGroup), `products.ts` (restore), `features/entry/EntryCell.tsx` (kind descpick).


---

## 10. Invoice Ship To (2026-12-17, uncommitted)

Party parameter `GST_SHIP_TO,` in `<company>.setup.party_para` switches it on (added live to rishabh_plastic27). Script: `db/company/ship-to.sql` (creates `ledger_shipto` in every company schema; it does not touch setup).

- `ledger_shipto`: one row per bill (`led_id` unique). `ship_mode` T typed, A the bill party's own address, P another party's address; the name, three address lines, city, pin, state (`ship_state_id` = idopt_master key), GSTIN and mobile are copied in full; `bill_code` = the bill's party, `ship_code`/`ship_address_id` = where it was copied from.
- Bill To stays `ledger.code`; all posting and the GST type (CGST+SGST / IGST) still follow the bill party. No Ship To on a bill = bill To.
- Invoice screen (not vouchers): the Debit / Credit button keeps its row with ADD / EDIT under it; from its right edge to the form's right edge the Bill To takes 60%, a 2% gap, the Ship To 38% (without the parameter the Bill To takes it all): heading row (Party Name [Bill To] / Ship To), box row (party name / Ship To combo: Same Party, Other Party, Type), address row. An expense book puts the expense name under the last column's address box. A party with several addresses asks the Bill To address (window headed BILL TO; saved as ledger.ent_address_id) and then the Ship To address (headed SHIP TO). Typed ones are offered again ("Typed before") for the same party.
- Used by: bill print (lib/entry/bill.ts), e-invoice ShipDtls (lib/einvoice-generate.ts), auto e-way bill export (lib/report/autoEwayBill.ts); delete and edit rewrite the row (lib/entry/save.ts).
- Not done: year-to-year transfer of `ledger_shipto`; the other bill print layouts (billDocument formats).

## Checklist when installing on another server

1. Restore / create company schemas.
2. `db/migrations/0001` ... `0006` (web schemas; on this server all six are applied: the `smart_web` tables of 0003-0006 exist).
3. `db/company/addon-tree.sql`, then `db/company/addon-priority.sql`, then `db/company/print-description.sql` (and `PRN_DESC,` in prn_para where wanted), then `db/company/ship-to.sql` (and `GST_SHIP_TO,` in party_para where wanted).
4. `scripts/payroll-setup.mts` for each company, then `--activate` if payroll is wanted.
5. Redo the live `smart_setup` edits: budget (program_body 475), target (program 45, queries 125 / 231, report 152 rows), parent / child (program_body 1103, query 235), similar product (entry 51 captions, menu, grid widths); `db/setup/multi-report-widths-options.sql` (Ageing / Clearance / Multi Reports widths and report options), then `db/setup/multi-report-functional-tab.sql` (Functional tab) and `db/setup/multi-report-product-options.sql` (Productwise report options).
6. Set parameters: `item_para` `PROD_CHILD_PARENT,`; addon `fiel_err` tags (`TREE,` `CHANGE_SAVE,` `SALE_TRG,` `RECP_TRG,` `PROD_TRG,`); `menu_para` `PAYROLL,`.
7. Keep keys in mind: `smart_setup` keys differ per server if rows were added in a different order, so look rows up by name (`field_unique_name`, `query_prog_id`, `actionmenu`), not by the numbers quoted here.

Future idea: move the live `smart_setup` edits (budget, target, parent / child, similar product) into a `db/setup/*.sql` script like `addon-tree.sql`, so they travel with git.

## Multi reports (2026-12)

Run once on each server, in this order: `db/setup/accountwise-multi-menu.sql`, `accountwise-multi-report.sql`, `daybook-column-widths.sql`, `register-all-books.sql`, `productwise-multi.sql` (Productwise Multi Reports, INVENTORY menu; applied here 2026-12-22).

## Party Growth Reports (2026-12-22)

- `db/setup/party-growth.sql` — menu under ANALYSIS REP. and its selection screen. Run after `accountwise-multi-report.sql`.
