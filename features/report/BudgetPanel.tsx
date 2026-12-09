"use client";

import { useState } from "react";
import type { BudgetUse } from "../../lib/report/planning";
import { useEscapeClose } from "../grid/useEscapeClose";
import { Icon } from "../ui/Icon";
import { PanelButtons, usePanelTools } from "./panelTools";

/**
 * Budget against actual for the accounts the report was run for (web only). The yearly figure is the
 * one kept on the account master, and a twelfth of it counts for each month the report's dates touch;
 * the actual is what the account did in those dates, as the Budget report works it out. A customer's
 * figure is a target (passing it is good: green, "above target"); a supplier's is a budget (passing it
 * is not: orange, "over budget"). The two are listed and totalled apart.
 */

const WITHIN = "#2a78d6";
const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const share = (used: number) => `${(used * 100).toFixed(1)}%`;

const KINDS = [
  { book: 2, name: "Target", who: "Customers", passed: "above target by", left: "short by", count: "Above target", done: "achieved", colour: "#2f8f4e" },
  { book: 3, name: "Budget", who: "Suppliers", passed: "over budget by", left: "left", count: "Over budget", done: "used", colour: "#eb6834" },
] as const;

type Order = "used" | "least" | "name" | "namez" | "variance";
type SavedView = { order: Order; overOnly: boolean; positiveOnly: boolean };

export function BudgetPanel({ budgets, period, viewKey = "budget", onClose }: { budgets: readonly BudgetUse[] | null; period: string; /** What a saved view is kept under (the report). */ viewKey?: string; onClose: () => void }) {
  useEscapeClose(onClose);
  const tools = usePanelTools<SavedView>(`smartwinfa.budget.${viewKey}`);
  const [overOnly, setOverOnly] = useState(tools.saved.overOnly ?? false);
  const [positiveOnly, setPositiveOnly] = useState(tools.saved.positiveOnly ?? false);
  const [order, setOrder] = useState<Order>(tools.saved.order ?? "used");

  const list = budgets ?? [];
  const months = list[0]?.months;
  const byName = (x: string, y: string) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
  const sections = KINDS.map((kind) => {
    const all = list.filter((item) => item.book === kind.book);
    const over = all.filter((item) => item.actual > item.budget);
    const shown = [...(overOnly ? over : all)].filter((item) => !positiveOnly || item.actual > 0).sort((a, b) => (order === "name" ? byName(a.name, b.name) : order === "namez" ? byName(b.name, a.name) : order === "variance" ? b.variance - a.variance : order === "least" ? a.used - b.used : b.used - a.used));
    const budget = all.reduce((sum, item) => sum + item.budget, 0);
    const actual = all.reduce((sum, item) => sum + item.actual, 0);
    return { ...kind, all, over, shown, budget, actual, unused: all.filter((item) => item.actual === 0).length };
  }).filter((section) => section.all.length > 0);
  const title = sections.length === 1 ? `${sections[0].name} vs actual` : sections.length === 2 ? "Target and budget vs actual" : "Budget vs actual";
  const shownCount = sections.reduce((sum, section) => sum + section.shown.length, 0);
  const lines = [["Account", "Type", "Yearly", "For the period", "Actual", "Achieved / used %", "Above (+) / below (-)"], ...sections.flatMap((section) => section.shown.map((item) => [item.name, section.name, money(item.yearly ?? item.budget), money(item.budget), money(item.actual), (item.used * 100).toFixed(1), money(item.variance)]))];

  return (
    <aside className="rp-chart rp-budget" aria-label={title}>
      <div className="rp-chart-head">
        <b><Icon name="budget" />{title}</b>
        <button type="button" className="rp-chart-close" onClick={onClose} aria-label="Close budget">×</button>
      </div>
      <p className="rp-chart-note">{period}. {months === undefined ? "The yearly figure" : `${months} ${months === 1 ? "month" : "months"} of the yearly figure (1/12 a month)`} from the account master; actual is the account&apos;s sales (customers) or purchases (suppliers) in these dates.</p>

      {budgets === null && <p className="rp-chart-empty">Run the report for accounts (tick the Account group) to see their budgets.</p>}
      {budgets !== null && list.length === 0 && <p className="rp-chart-empty">None of these accounts has a budget. Enter it in the account master.</p>}

      {list.length > 0 && (
        <>
          <div className="rp-chart-controls">
            <label>Order
              <select value={order} onChange={(event) => setOrder(event.target.value as Order)}>
                <option value="used">Highest % first</option>
                <option value="least">Lowest % first</option>
                <option value="variance">Biggest amount above first</option>
                <option value="name">Name, A to Z</option>
                <option value="namez">Name, Z to A</option>
              </select>
            </label>
            <label className="rp-compare-sort"><input type="checkbox" checked={overOnly} onChange={(event) => setOverOnly(event.target.checked)} /> Above the figure only</label>
            <label className="rp-compare-sort"><input type="checkbox" checked={positiveOnly} onChange={(event) => setPositiveOnly(event.target.checked)} /> Only figures above zero</label>
          </div>
          <PanelButtons note={tools.note} copyDisabled={shownCount === 0} onCopy={() => void tools.copy(lines)} onSave={() => tools.save({ order, overOnly, positiveOnly })} onReset={tools.reset} />
          {sections.map((section) => (
            <section key={section.book} aria-label={`${section.who}: ${section.name.toLowerCase()}`}>
              <p className="rp-chart-note"><b>{section.who} ({section.name.toLowerCase()})</b></p>
              <div className="rp-cards">
                <div className="rp-card"><span>{section.name}</span><b>{money(section.budget)}</b></div>
                <div className="rp-card"><span>Actual</span><b>{money(section.actual)}</b></div>
                <div className="rp-card"><span>{section.done === "used" ? "Used" : "Achieved"}</span><b>{share(section.budget === 0 ? 0 : section.actual / section.budget)}</b><small>of {section.all.length} {section.all.length === 1 ? "account" : "accounts"}</small></div>
                <div className="rp-card"><span>{section.count}</span><b>{section.over.length}</b><small>{section.unused} with nothing done</small></div>
              </div>
              {section.shown.length === 0 ? <p className="rp-chart-empty">No account to show.</p> : (
                <ul className="rp-budget-list">
                  {section.shown.map((item) => {
                    const passed = item.actual > item.budget;
                    return (
                      <li key={item.code}>
                        <div className="rp-budget-row"><b title={item.name}>{item.name}</b><span>{passed ? `▲ ${section.passed} ${money(item.variance)}` : `${section.left} ${money(-item.variance)}`}</span></div>
                        <div className="rp-budget-bar" role="img" aria-label={`${item.name}: ${share(item.used)} ${section.done}`}><i style={{ width: `${Math.min(1, Math.max(0, item.used)) * 100}%`, background: passed ? section.colour : WITHIN }} /></div>
                        <div className="rp-budget-row rp-budget-sub"><span>{money(item.actual)} of {money(item.budget)}{item.yearly === undefined ? "" : ` (year ${money(item.yearly)})`}</span><span>{share(item.used)}</span></div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </>
      )}
    </aside>
  );
}
