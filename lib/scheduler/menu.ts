/**
 * The Scheduler menu item, placed under the UTILITY menu (smart_setup.menumaster) the same way as the Chat item (lib/menu-items.ts).
 * The separate SCHEDULER menu it used to have is retired.
 */

import type { MenuItem } from "../menu-items.ts";

export const SCHEDULER_ACTION = "SCHEDULER";

export const SCHEDULER_MENU_ITEMS: readonly MenuItem[] = [
  { text: "&My Schedules", actionCode: SCHEDULER_ACTION, shortName: "SCHED_MY", parent: "U_UTILITY" },
];

/** Top-level menus this item used to live under; removed once empty. */
export const SCHEDULER_RETIRED_MENUS = ["MENU_SCHEDULER"] as const;
