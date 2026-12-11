"use client";

import { useEffect } from "react";
import { messageBox } from "../ui/MessageBox";

/**
 * Shows the scheduled popup messages of the signed-in user. Mounted once in the app shell. It checks every 30 seconds while the window is
 * visible, and again as soon as the window comes back to the front. Each popup waits for its OK; the next one follows. Signed out, the
 * check is refused and nothing is shown.
 */

const CHECK_MS = 30_000;

export function PopupNotifier() {
  useEffect(() => {
    let busy = false;
    let stopped = false;

    const check = async () => {
      if (busy || stopped || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const response = await fetch("/api/notifications", { cache: "no-store" });
        if (response.ok) {
          const body = (await response.json()) as { items?: { title: string; message: string }[] };
          for (const item of body.items ?? []) await messageBox.alert(item.message, item.title, "info");
        }
      } catch {
        // Offline or signed out: try again at the next check.
      } finally {
        busy = false;
      }
    };

    const timer = window.setInterval(() => void check(), CHECK_MS);
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    void check();

    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
