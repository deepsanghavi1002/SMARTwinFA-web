import assert from "node:assert/strict";
import test from "node:test";
import { pasteTicks } from "../lib/report/tickCopy.ts";

const account = { grid: "C1HelpAccount", offered: ["1", "2", "3"] };
const addon = { grid: "C1HelpAddon", offered: ["7"] };
const groups = [
  { key: "1|-1", text: "Account", value: "-1", showControls: "C1HelpAccount" },
  { key: "2|11", text: "Area", value: "11", showControls: "C1HelpAddon" },
  { key: "2|12", text: "Salesman", value: "12", showControls: "C1HelpAddon" },
];
const copied = { from: "Ledger", lists: [
  { grid: "C1HelpAccount", keys: ["1", "3", "99"], groups: [{ text: "Account", value: "-1" }] },
  { grid: "C1HelpAddon", keys: ["7"], groups: [{ text: "Salesman", value: "12" }] },
] };

test("the copied names are ticked and their groups with them", () => {
  const result = pasteTicks(copied, [account, addon], groups, [], false);
  assert.deepEqual(result.ticks, { C1HelpAccount: ["1", "3"], C1HelpAddon: ["7"] });
  assert.deepEqual(result.groups, ["1|-1", "2|12"], "the addon's own group, not the first one that shows the list");
  assert.deepEqual([result.ticked, result.missing], [3, 1]);
});

test("a list the report does not have is counted, not ticked", () => {
  const result = pasteTicks(copied, [account], groups.slice(0, 1), [], false);
  assert.deepEqual(result.ticks, { C1HelpAccount: ["1", "3"] });
  assert.deepEqual([result.ticked, result.missing], [2, 2]);
});

test("a multi report takes one list and one group", () => {
  const result = pasteTicks(copied, [account, addon], groups, ["2|11"], true);
  assert.deepEqual(result.ticks, { C1HelpAccount: ["1", "3"] });
  assert.deepEqual(result.groups, ["1|-1"]);
});

test("a report with no groups still ticks its list", () => {
  assert.deepEqual(pasteTicks(copied, [account], [], [], false).ticks, { C1HelpAccount: ["1", "3"] });
});
