import assert from "node:assert/strict";
import test from "node:test";
import { fileProblem, formatSize, MAX_FILE_BYTES } from "../lib/chat/fileRules.ts";

test("ordinary office files can be sent", () => {
  for (const name of ["bill.pdf", "stock.XLSX", "letter.docx", "photo.jpg", "data.csv", "backup.zip", "README"]) {
    assert.equal(fileProblem(name, 1000), null, name);
  }
});

test("programs, scripts and web pages are refused", () => {
  for (const name of ["setup.exe", "run.BAT", "a.pdf.js", "page.html", "script.ps1", "trick.exe.", "trick.exe "]) {
    assert.match(fileProblem(name, 1000) ?? "", /cannot be sent/, name);
  }
});

test("size and name limits", () => {
  assert.equal(fileProblem("a.pdf", MAX_FILE_BYTES), null);
  assert.match(fileProblem("a.pdf", MAX_FILE_BYTES + 1) ?? "", /at most 100 MB/);
  assert.match(fileProblem("a.pdf", 0) ?? "", /empty/);
  assert.match(fileProblem("", 10) ?? "", /name/);
  assert.equal(formatSize(1536), "2 KB");
  assert.equal(formatSize(5 * 1024 * 1024), "5.0 MB");
});
