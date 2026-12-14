"use client";

import { useEffect, useSyncExternalStore } from "react";
import { formatSize } from "../../lib/chat/fileRules";
import { acceptFile, cancelTransfer, dismissTransfer, saveFile, startTransferCheck, subscribeTransfers, transferSnapshot, type Transfer } from "./transfers";

/**
 * The file transfer cards in the bottom right corner: incoming offers (Accept / Decline), progress and the result. Mounted once in the app
 * shell, so an offer arrives whichever screen is open. Styles are in app/chat.css.
 */

const NONE: readonly Transfer[] = [];

function statusOf(transfer: Transfer): string {
  const percent = Math.floor((transfer.moved / transfer.size) * 100);
  if (transfer.state === "preparing") return "Preparing…";
  if (transfer.state === "waiting") return `Waiting for ${transfer.peerName} to accept…`;
  if (transfer.state === "asking") return "Do you want to receive this file?";
  if (transfer.state === "connecting") return "Connecting…";
  if (transfer.state === "transferring") return `${transfer.direction === "out" ? "Sending" : "Receiving"} ${percent}%`;
  return transfer.note;
}

export function FileTransfers() {
  const transfers = useSyncExternalStore(subscribeTransfers, transferSnapshot, () => NONE);

  useEffect(() => startTransferCheck(), []);

  // Leaving or reloading the page stops a running transfer, so the browser asks first.
  const running = transfers.some((transfer) => transfer.state === "waiting" || transfer.state === "connecting" || transfer.state === "transferring");
  useEffect(() => {
    if (!running) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  if (transfers.length === 0) return null;

  return (
    <div className="chat-transfers" aria-label="File transfers">
      {transfers.map((transfer) => {
        const over = transfer.state === "done" || transfer.state === "failed";
        return (
          <div key={transfer.id} className={`chat-transfer chat-transfer-${transfer.state}`}>
            <div className="chat-transfer-who">{transfer.direction === "out" ? `To ${transfer.peerName}` : `From ${transfer.peerName}`}</div>
            <div className="chat-transfer-name">📎 {transfer.name} <span>({formatSize(transfer.size)})</span></div>
            <div className="chat-transfer-status" role="status">{statusOf(transfer)}</div>
            {transfer.state === "transferring" ? <progress max={transfer.size} value={transfer.moved} /> : null}
            <div className="chat-transfer-actions">
              {transfer.state === "asking" ? (
                <>
                  <button type="button" className="chat-transfer-main" onClick={() => void acceptFile(transfer.id)}>Accept</button>
                  <button type="button" onClick={() => cancelTransfer(transfer.id)}>Decline</button>
                </>
              ) : null}
              {!over && transfer.state !== "asking" ? <button type="button" onClick={() => cancelTransfer(transfer.id)}>Cancel</button> : null}
              {transfer.url ? <button type="button" onClick={() => saveFile(transfer.url!, transfer.name)}>Save again</button> : null}
              {over ? <button type="button" onClick={() => dismissTransfer(transfer.id)}>Close</button> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
