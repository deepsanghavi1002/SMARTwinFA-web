import { addPopup } from "../../notifications/store.ts";
import type { JobType } from "../jobTypes.ts";

/**
 * Shows a message popup to the user at the scheduled time. The popup appears when the user's app is open: the job queues it, and the open
 * app picks it up on its next check (features/notify/PopupNotifier.tsx). Parameters: title (optional) and message (required).
 */

const MAX_TITLE = 80;
const MAX_MESSAGE = 500;

export const showPopupMessage: JobType = {
  description: "Show a message popup",
  check: (parameters) => {
    const message = typeof parameters.message === "string" ? parameters.message.trim() : "";
    if (message === "") return "Type the message to show";
    if (message.length > MAX_MESSAGE) return `The message is longer than ${MAX_MESSAGE} characters`;
    return null;
  },
  run: async ({ userNo, parameters }) => {
    const message = String(parameters.message ?? "").trim();
    const title = String(parameters.title ?? "").trim().slice(0, MAX_TITLE) || "Reminder";
    if (message === "") return;
    await addPopup(userNo, title, message.slice(0, MAX_MESSAGE));
  },
};
