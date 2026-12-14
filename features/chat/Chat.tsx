"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatContact, ChatLine } from "../../lib/chat/store";
import { useWindowActive } from "../ui/activeWindow";
import { isMessageBoxOpen } from "../ui/MessageBox";
import { sendFile } from "./transfers";

/**
 * CHAT: one-to-one messages between users, laid out like a messaging app. The contact list is on the left; the conversation with the
 * selected person is on the right, with bubbles, times, date separators and ticks (one tick sent, two blue ticks read). The list refreshes
 * every 10 seconds and the open conversation every 3 seconds. Styles are in app/chat.css.
 */

const CONTACTS_MS = 10_000;
const THREAD_MS = 3_000;

type ContactsResult = { ok: true; contacts: ChatContact[] } | { ok: false; error: string };
type ThreadResult = { ok: true; messages: ChatLine[] } | { ok: false; error: string };

async function fetchContacts(): Promise<ContactsResult> {
  try {
    const response = await fetch("/api/chat", { cache: "no-store" });
    const body = (await response.json()) as { contacts?: ChatContact[]; error?: string };
    if (!response.ok) return { ok: false, error: body.error ?? "Contacts could not be loaded" };
    return { ok: true, contacts: body.contacts ?? [] };
  } catch {
    return { ok: false, error: "Contacts could not be loaded" };
  }
}

async function fetchThread(peer: number, after: number): Promise<ThreadResult> {
  try {
    const response = await fetch(`/api/chat?peer=${peer}&after=${after}`, { cache: "no-store" });
    const body = (await response.json()) as { messages?: ChatLine[]; error?: string };
    if (!response.ok) return { ok: false, error: body.error ?? "Messages could not be loaded" };
    return { ok: true, messages: body.messages ?? [] };
  } catch {
    return { ok: false, error: "Messages could not be loaded" };
  }
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(date, today)) return "Today";
  if (same(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function previewOf(body: string | null): string {
  if (!body) return "No messages yet";
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
}

function ChatIcon() {
  return <svg className="chat-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg>;
}

function RefreshIcon() {
  return <svg className="chat-icon-small" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>;
}

function SearchIcon() {
  return <svg className="chat-icon-small" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="M16 16l4 4" /></svg>;
}

function PersonIcon() {
  return <svg className="chat-icon-small" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5M17 8v6M14 11h6" /></svg>;
}

export function Chat({ title, onClose }: { title: string; menuShortName?: string; onClose: () => void }) {
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [peer, setPeer] = useState<number | null>(null);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const lastId = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const inFront = useWindowActive();

  // Escape closes the open conversation only: the right side goes back to "Choose a person to start a conversation". The Messages window
  // itself stays open. Only the window in front reacts, and a message box answers Escape first.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !inFront.current || isMessageBoxOpen() || peer === null) return;
      event.preventDefault();
      setPeer(null);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [inFront, peer]);

  const applyContacts = (result: ContactsResult) => {
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    setContacts(result.contacts);
  };

  const applyThread = (result: ThreadResult, replace: boolean) => {
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    if (result.messages.length > 0) lastId.current = result.messages[result.messages.length - 1].id;
    setLines((current) => {
      if (replace) return result.messages;
      const seen = new Set(current.map((line) => line.id));
      return [...current, ...result.messages.filter((line) => !seen.has(line.id))];
    });
  };

  // The contact list: now, and every 10 seconds.
  useEffect(() => {
    void fetchContacts().then(applyContacts);
    const timer = window.setInterval(() => void fetchContacts().then(applyContacts), CONTACTS_MS);
    return () => window.clearInterval(timer);
  }, []);

  // The open conversation: load it, mark it read, then take new messages every 3 seconds.
  useEffect(() => {
    if (peer === null) return;
    lastId.current = 0;
    const markAndRefresh = () => {
      void fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "read", peer }),
      }).then(() => fetchContacts().then(applyContacts));
    };
    void fetchThread(peer, 0).then((result) => {
      applyThread(result, true);
      markAndRefresh();
    });
    const timer = window.setInterval(() => {
      void fetchThread(peer, lastId.current).then((result) => {
        applyThread(result, false);
        if (result.ok && result.messages.some((line) => !line.mine)) markAndRefresh();
      });
    }, THREAD_MS);
    return () => window.clearInterval(timer);
  }, [peer]);

  // Keep the newest message in view.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lines.length, peer]);

  const current = contacts.find((contact) => contact.userNo === peer) ?? null;
  const visibleContacts = useMemo(
    () => contacts.filter((contact) => contact.name.toLowerCase().includes(search.trim().toLowerCase())),
    [contacts, search],
  );

  const send = async () => {
    const text = draft.trim();
    if (text === "" || peer === null || sending) return;
    setSending(true);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send", peer, body: text }),
      });
      const body = (await response.json()) as { message?: ChatLine; error?: string };
      if (!response.ok || !body.message) {
        setMessage(body.error ?? "The message was not sent");
        return;
      }
      setDraft("");
      setMessage("");
      lastId.current = body.message.id;
      const sent = body.message;
      setLines((existing) => [...existing, sent]);
      void fetchContacts().then(applyContacts);
    } catch {
      setMessage("The message was not sent. Check the connection and try again.");
    } finally {
      setSending(false);
    }
  };

  // A file goes straight to the other user's computer (transfers.ts); its progress shows in the bottom right corner.
  const attach = async (file: File | undefined) => {
    if (!file || !current) return;
    setMessage("");
    const problem = await sendFile(current.userNo, current.name, file);
    if (problem) setMessage(problem);
  };

  // Lines with a date separator before the first message of each day.
  const rows = useMemo(() => {
    const out: ({ kind: "day"; key: string; label: string } | { kind: "line"; key: number; line: ChatLine })[] = [];
    let previousDay = "";
    for (const line of lines) {
      const day = dayLabel(line.at);
      if (day !== previousDay) {
        out.push({ kind: "day", key: `day-${line.id}`, label: day });
        previousDay = day;
      }
      out.push({ kind: "line", key: line.id, line });
    }
    return out;
  }, [lines]);

  return (
    <section className={`chat-window ${peer !== null ? "chat-open" : ""}`} aria-label={title}>
      <aside className="chat-list" aria-label="Contacts">
        <header className="chat-list-head">
          <span className="chat-title"><ChatIcon />{title}</span>
          <div className="chat-head-actions">
            <button type="button" className="chat-refresh" onClick={() => void fetchContacts().then(applyContacts)}>
              <RefreshIcon />Refresh
            </button>
            <button type="button" className="chat-close" onClick={onClose} aria-label="Close">×</button>
          </div>
        </header>
        <label className="chat-search-box">
          <SearchIcon />
          <input
            className="chat-search"
            placeholder="Search people..."
            aria-label="Search people"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="chat-contacts">
          {visibleContacts.length === 0 ? <div className="chat-empty-list">No people to show.</div> : null}
          {visibleContacts.map((contact, index) => (
            <button
              type="button"
              key={contact.userNo}
              className={`chat-contact ${contact.userNo === peer ? "chat-contact-on" : ""}`}
              onClick={() => setPeer(contact.userNo)}
            >
              <span className={`chat-avatar chat-avatar-${index % 4}`} aria-hidden="true">
                {initials(contact.name)}
                {contact.online ? <span className="chat-dot" /> : null}
              </span>
              <span className="chat-contact-text">
                <span className="chat-contact-top">
                  <span className="chat-contact-who">
                    <span className="chat-contact-name">{contact.name}</span>
                    <span className={`chat-status ${contact.online ? "chat-status-online" : ""}`}>{contact.online ? "Online" : "Offline"}</span>
                  </span>
                  {contact.lastAt ? <span className="chat-contact-time">{clock(contact.lastAt)}</span> : null}
                </span>
                <span className="chat-contact-bottom">
                  <span className="chat-preview">{previewOf(contact.lastBody)}</span>
                  {contact.unread > 0 ? <span className="chat-badge">{contact.unread}</span> : null}
                </span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      <section className="chat-thread" aria-label="Conversation">
        {current === null ? (
          <div className="chat-empty">
            <div className="chat-empty-bar"><PersonIcon />Choose a person to start a conversation</div>
            <div className="chat-empty-body">
              <svg className="chat-empty-art" viewBox="0 0 240 180" aria-hidden="true">
                <ellipse cx="120" cy="92" rx="110" ry="78" fill="#e8f1fd" />
                <path d="M30 150 q90 14 180 0" stroke="#d6e6fb" strokeWidth="6" fill="none" strokeLinecap="round" />
                <path d="M20 40 l-12 -6 M22 52 l-14 0 M26 30 l-8 -10" stroke="#2563eb" strokeWidth="3" strokeLinecap="round" />
                <rect x="72" y="50" width="92" height="62" rx="18" fill="#2563eb" />
                <path d="M86 110 l-6 16 l20 -12 z" fill="#2563eb" />
                <circle cx="92" cy="81" r="5" fill="#ffffff" /><circle cx="109" cy="81" r="5" fill="#ffffff" /><circle cx="126" cy="81" r="5" fill="#ffffff" />
                <rect x="124" y="80" width="78" height="50" rx="16" fill="#a5a4f0" />
                <path d="M186 128 l10 14 l-22 -8 z" fill="#a5a4f0" />
                <circle cx="150" cy="105" r="4.5" fill="#ffffff" /><circle cx="165" cy="105" r="4.5" fill="#ffffff" /><circle cx="180" cy="105" r="4.5" fill="#ffffff" />
              </svg>
              <h3>No Conversation Selected</h3>
              <p>Select a contact from the left to start chatting</p>
            </div>
          </div>
        ) : (
          <>
            <header className="chat-thread-head">
              <button type="button" className="chat-back" onClick={() => setPeer(null)} aria-label="Back to contacts">‹</button>
              <span className="chat-avatar" aria-hidden="true">{initials(current.name)}</span>
              <span className="chat-peer">
                <strong>{current.name}</strong>
                <small className={current.online ? "chat-online" : ""}>{current.online ? "Online" : "Offline"}</small>
              </span>
            </header>

            <div className="chat-lines" role="log" aria-live="polite">
              {rows.map((row) => row.kind === "day" ? (
                <div key={row.key} className="chat-day"><span>{row.label}</span></div>
              ) : (
                <div key={row.key} className={`chat-row ${row.line.mine ? "chat-row-mine" : "chat-row-theirs"}`}>
                  <div className="chat-bubble">
                    <div className="chat-text">{row.line.body}</div>
                    <div className="chat-meta">
                      <span>{clock(row.line.at)}</span>
                      {row.line.mine ? <span className={`chat-ticks ${row.line.read ? "chat-ticks-read" : ""}`} aria-label={row.line.read ? "Read" : "Sent"}>{row.line.read ? "✓✓" : "✓"}</span> : null}
                    </div>
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>

            <form
              className="chat-compose"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <input
                ref={picker}
                type="file"
                hidden
                onChange={(event) => {
                  void attach(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                className="chat-attach"
                disabled={!current.online}
                title={current.online ? "Send a file (up to 100 MB)" : `${current.name} must have the application open to receive a file`}
                aria-label="Send a file"
                onClick={() => picker.current?.click()}
              >
                📎
              </button>
              <textarea
                aria-label="Message"
                placeholder="Type a message"
                rows={1}
                maxLength={2000}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              <button type="submit" className="chat-send" disabled={sending || draft.trim() === ""}>Send</button>
            </form>
          </>
        )}
        {message ? <div className="chat-message" role="status">{message}</div> : null}
      </section>
    </section>
  );
}
