/**
 * The Chat menu item, placed under the UTILITY menu (smart_setup.menumaster) (lib/menu-items.ts). The separate CHAT menu it used to have is
 * retired.
 */

import type { MenuItem } from "../menu-items.ts";

export const CHAT_ACTION = "CHAT";

export const CHAT_MENU_ITEMS: readonly MenuItem[] = [
  { text: "&Messages", actionCode: CHAT_ACTION, shortName: "CHAT_MSG", parent: "U_UTILITY" },
];

/** Top-level menus this item used to live under; removed once empty. */
export const CHAT_RETIRED_MENUS = ["MENU_CHAT"] as const;
