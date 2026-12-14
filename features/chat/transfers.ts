"use client";

import { fileProblem, formatSize } from "../../lib/chat/fileRules";
import type { Signal } from "../../lib/chat/signals";

/**
 * Sends a file straight from one user's browser to another's (WebRTC data channel). The server only carries the short connection messages
 * (/api/chat/signal); the file is never stored or passed through it. The state lives here, outside the screens, so a transfer goes on when the
 * Messages window is closed. FileTransfers.tsx shows it.
 *
 * ICE_SERVERS is empty: computers on the same office network find each other directly. For users on different networks, add a STUN server and,
 * where the direct route is blocked, a TURN relay.
 */

const ICE_SERVERS: RTCIceServer[] = [];
const BLOCK = 1024 * 1024;
const CHUNK = 16 * 1024;
const BUFFER_HIGH = 4 * 1024 * 1024;
const ANSWER_MS = 120_000;
const CONNECT_MS = 25_000;
const IDLE_POLL_MS = 5_000;
const BUSY_POLL_MS = 1_500;
const SIGNED_OUT_POLL_MS = 30_000;

export type TransferState = "preparing" | "waiting" | "asking" | "connecting" | "transferring" | "done" | "failed";
export type Transfer = {
  id: string;
  peer: number;
  peerName: string;
  direction: "in" | "out";
  name: string;
  size: number;
  state: TransferState;
  moved: number;
  note: string;
  /** The received file, for the Save button. */
  url?: string;
};

type Link = { pc?: RTCPeerConnection; file?: File; sdp?: string; timer?: number };

let transfers: readonly Transfer[] = [];
const links = new Map<string, Link>();
const listeners = new Set<() => void>();
let wakePoll: (() => void) | null = null;

export function subscribeTransfers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function transferSnapshot(): readonly Transfer[] {
  return transfers;
}

const finished = (transfer: Transfer) => transfer.state === "done" || transfer.state === "failed";
const find = (id: string) => transfers.find((transfer) => transfer.id === id);
const active = (id: string) => {
  const transfer = find(id);
  return transfer !== undefined && !finished(transfer);
};

function publish(next: readonly Transfer[]) {
  transfers = next;
  for (const listener of listeners) listener();
}

function update(id: string, change: Partial<Transfer>) {
  publish(transfers.map((transfer) => (transfer.id === id ? { ...transfer, ...change } : transfer)));
}

function close(id: string) {
  const link = links.get(id);
  if (!link) return;
  window.clearTimeout(link.timer);
  link.pc?.close();
  links.delete(id);
}

function fail(id: string, note: string) {
  if (!active(id)) return;
  update(id, { state: "failed", note });
  close(id);
}

function deadline(id: string, ms: number, note: string) {
  const link = links.get(id);
  if (!link) return;
  window.clearTimeout(link.timer);
  link.timer = window.setTimeout(() => {
    void signal(id, "cancel").catch(() => undefined);
    fail(id, note);
  }, ms);
}

async function signal(id: string, kind: Signal["kind"], payload: Signal["payload"] = {}): Promise<void> {
  const transfer = find(id);
  if (!transfer) return;
  const response = await fetch("/api/chat/signal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ peer: transfer.peer, transferId: id, kind, payload }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "The other user could not be reached");
  }
}

function newId(): string {
  // randomUUID needs HTTPS; getRandomValues also works on a plain http office address.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Waits until the connection has listed its network addresses, so one signal carries them all. */
function gathered(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const done = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const timer = window.setTimeout(done, 3_000);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

function connection(id: string): RTCPeerConnection {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState === "failed") fail(id, "The two computers could not connect to each other");
  });
  return pc;
}

/** Offers a file to another user. Returns the reason when it cannot be offered. */
export async function sendFile(peer: number, peerName: string, file: File): Promise<string | null> {
  const problem = fileProblem(file.name, file.size);
  if (problem) return problem;
  if (transfers.some((transfer) => transfer.direction === "out" && !finished(transfer))) return "Wait for the file you are sending to finish";
  const id = newId();
  publish([...transfers, { id, peer, peerName, direction: "out", name: file.name, size: file.size, state: "preparing", moved: 0, note: "" }]);
  try {
    const pc = connection(id);
    links.set(id, { pc, file });
    const channel = pc.createDataChannel("file");
    channel.binaryType = "arraybuffer";
    channel.onopen = () => void pump(id, channel, file);
    channel.onmessage = (event) => {
      if (event.data === "received") void delivered(id);
    };
    channel.onclose = () => fail(id, "The connection closed before the file arrived");
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (!active(id)) return null;
    await signal(id, "offer", { sdp: pc.localDescription?.sdp, name: file.name, size: file.size });
    update(id, { state: "waiting" });
    deadline(id, ANSWER_MS, `${peerName} did not accept the file`);
    wakePoll?.();
    return null;
  } catch (error) {
    const note = error instanceof Error ? error.message : "The file could not be sent";
    fail(id, note);
    return note;
  }
}

async function pump(id: string, channel: RTCDataChannel, file: File) {
  if (!active(id)) return;
  window.clearTimeout(links.get(id)?.timer);
  update(id, { state: "transferring" });
  channel.bufferedAmountLowThreshold = BLOCK;
  try {
    for (let offset = 0; offset < file.size; offset += BLOCK) {
      const block = await file.slice(offset, offset + BLOCK).arrayBuffer();
      for (let at = 0; at < block.byteLength; at += CHUNK) {
        if (channel.bufferedAmount > BUFFER_HIGH) {
          await new Promise<void>((resolve) => {
            const go = () => {
              channel.removeEventListener("bufferedamountlow", go);
              channel.removeEventListener("close", go);
              resolve();
            };
            channel.addEventListener("bufferedamountlow", go);
            channel.addEventListener("close", go);
          });
        }
        if (!active(id) || channel.readyState !== "open") return;
        channel.send(block.slice(at, at + CHUNK));
      }
      update(id, { moved: Math.min(file.size, offset + block.byteLength) });
    }
  } catch {
    void signal(id, "cancel").catch(() => undefined);
    fail(id, "The file could not be read");
  }
}

/** The receiver has the whole file: note it in the conversation. */
async function delivered(id: string) {
  const transfer = find(id);
  if (!transfer || !active(id)) return;
  update(id, { state: "done", moved: transfer.size, note: "Delivered" });
  close(id);
  await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "send", peer: transfer.peer, body: `📎 File sent: ${transfer.name} (${formatSize(transfer.size)})` }),
  }).catch(() => undefined);
}

export async function acceptFile(id: string): Promise<void> {
  const transfer = find(id);
  const link = links.get(id);
  if (!transfer || !link?.sdp || transfer.state !== "asking") return;
  update(id, { state: "connecting" });
  try {
    const pc = connection(id);
    link.pc = pc;
    pc.ondatachannel = (event) => receive(id, event.channel);
    await pc.setRemoteDescription({ type: "offer", sdp: link.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    if (!active(id)) return;
    deadline(id, CONNECT_MS, "The two computers could not connect to each other");
    await signal(id, "answer", { sdp: pc.localDescription?.sdp });
    wakePoll?.();
  } catch (error) {
    fail(id, error instanceof Error ? error.message : "The file could not be received");
  }
}

function receive(id: string, channel: RTCDataChannel) {
  const expected = find(id)?.size ?? 0;
  const parts: ArrayBuffer[] = [];
  let count = 0;
  let shown = 0;
  channel.binaryType = "arraybuffer";
  window.clearTimeout(links.get(id)?.timer);
  update(id, { state: "transferring" });
  channel.onmessage = (event) => {
    if (!active(id)) return;
    const part = event.data as ArrayBuffer;
    parts.push(part);
    count += part.byteLength;
    if (count > expected) {
      fail(id, "The file is larger than announced");
      return;
    }
    if (count < expected) {
      if (count - shown >= BLOCK / 2) {
        shown = count;
        update(id, { moved: count });
      }
      return;
    }
    const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
    update(id, { state: "done", moved: count, note: "Saved to your Downloads folder", url });
    saveFile(url, find(id)?.name ?? "file");
    channel.send("received");
    // The sender closes first, so the "received" message is not lost.
    window.setTimeout(() => close(id), 5_000);
  };
  channel.onclose = () => fail(id, "The connection closed before the file arrived");
}

export function saveFile(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

/** Stops a transfer: a refusal before it starts, a cancel afterwards. */
export function cancelTransfer(id: string) {
  const transfer = find(id);
  if (!transfer || finished(transfer)) return;
  void signal(id, transfer.state === "asking" ? "decline" : "cancel").catch(() => undefined);
  fail(id, transfer.state === "asking" ? "You declined the file" : "Cancelled");
}

export function dismissTransfer(id: string) {
  const transfer = find(id);
  if (!transfer || !finished(transfer)) return;
  if (transfer.url) URL.revokeObjectURL(transfer.url);
  publish(transfers.filter((each) => each.id !== id));
}

export async function receiveSignals(signals: Signal[]) {
  for (const item of signals) {
    const id = item.transferId;
    const transfer = find(id);
    if (item.kind === "offer") {
      const name = String(item.payload.name ?? "");
      const size = Number(item.payload.size);
      if (transfer || !item.payload.sdp || fileProblem(name, size)) continue;
      links.set(id, { sdp: item.payload.sdp });
      publish([...transfers, { id, peer: item.from, peerName: item.fromName, direction: "in", name, size, state: "asking", moved: 0, note: "" }]);
      deadline(id, ANSWER_MS, "The offer expired");
      continue;
    }
    // A reply counts only from the user the file is going to or coming from.
    if (!transfer || transfer.peer !== item.from || finished(transfer)) continue;
    if (item.kind === "decline") fail(id, `${transfer.peerName} declined the file`);
    else if (item.kind === "cancel") fail(id, `${transfer.peerName} cancelled`);
    else if (item.kind === "answer" && transfer.direction === "out" && item.payload.sdp) {
      update(id, { state: "connecting" });
      deadline(id, CONNECT_MS, "The two computers could not connect to each other");
      try {
        await links.get(id)?.pc?.setRemoteDescription({ type: "answer", sdp: item.payload.sdp });
      } catch {
        fail(id, "The two computers could not connect to each other");
      }
    }
  }
}

/**
 * Checks for signals while the application is open: every 5 seconds, faster while a transfer is being set up. This check is also what marks the
 * user as online. Returns the function that stops it.
 */
export function startTransferCheck(): () => void {
  let timer: number | undefined;
  let stopped = false;
  let running = false;

  const check = async () => {
    if (stopped || running) return;
    running = true;
    window.clearTimeout(timer);
    let next = IDLE_POLL_MS;
    try {
      const open = transfers.filter((transfer) => !finished(transfer));
      const params = new URLSearchParams({ ids: open.map((transfer) => transfer.id).join(","), visible: document.visibilityState === "visible" ? "1" : "0" });
      const response = await fetch(`/api/chat/signal?${params}`, { cache: "no-store" });
      if (response.ok) {
        const body = (await response.json()) as { signals?: Signal[] };
        await receiveSignals(body.signals ?? []);
        if (transfers.some((transfer) => transfer.state === "waiting" || transfer.state === "connecting")) next = BUSY_POLL_MS;
      } else if (response.status === 401 || response.status === 403) {
        // Signed out: a transfer belongs to the user who started it.
        for (const transfer of transfers) fail(transfer.id, "Signed out");
        for (const transfer of transfers) dismissTransfer(transfer.id);
        next = SIGNED_OUT_POLL_MS;
      }
    } catch {
      // Offline: try again at the next check.
    } finally {
      running = false;
      if (!stopped) timer = window.setTimeout(() => void check(), next);
    }
  };

  wakePoll = () => void check();
  const onVisible = () => void check();
  document.addEventListener("visibilitychange", onVisible);
  void check();

  return () => {
    stopped = true;
    wakePoll = null;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
