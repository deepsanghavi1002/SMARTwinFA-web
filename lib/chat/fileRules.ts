/** Rules for files sent directly between users. Used by the browser (before sending and before accepting) and by the signal API. */

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/** Programs, scripts and web pages: opening one that somebody sent can run it on the receiver's computer. */
const BLOCKED = new Set([
  "apk", "app", "bat", "cmd", "com", "cpl", "dll", "exe", "gadget", "hta", "htm", "html", "jar", "js", "jse", "lnk", "mjs", "msc", "msi", "msp",
  "pif", "ps1", "reg", "scr", "sh", "svg", "url", "vb", "vbe", "vbs", "ws", "wsf", "wsh", "xhtml",
]);

/** The reason a file cannot be sent, or null when it can. */
export function fileProblem(name: string, size: number): string | null {
  const clean = name.trim();
  if (clean === "" || clean.length > 200) return "The file name is empty or too long";
  if (!Number.isInteger(size) || size <= 0) return "The file is empty";
  if (size > MAX_FILE_BYTES) return `A file can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB`;
  const bare = clean.replace(/[. ]+$/, "");
  const extension = bare.includes(".") ? bare.slice(bare.lastIndexOf(".") + 1).toLowerCase() : "";
  if (BLOCKED.has(extension)) return `.${extension} files cannot be sent (programs, scripts and web pages are blocked)`;
  return null;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
