// Every English text on the pages and in the bot has a Thai version.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { TEXT } from "../src/text.js";

const PUBLIC = new URL("../public/", import.meta.url);
const read = (f) => readFileSync(new URL(f, PUBLIC), "utf8");
const TH = new Function(read("th.js") + "return TH")();
const pages = readdirSync(PUBLIC).filter((f) => f.endsWith(".html"));

const used = new Set();
for (const f of [...pages, ...pages.map((p) => p.replace(".html", ".js")), "i18n.js"]) {
  const source = read(f);
  for (const [, , text] of source.matchAll(/<(\w+)[^<>]*\sdata-t>(.*?)<\/\1>/gs)) used.add(text.trim().replace(/\s+/g, " "));
  for (const [, text] of source.matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g)) used.add(JSON.parse(text));
}

test("pages: nothing untranslated, nothing left over", () => {
  assert.ok(used.size > 100);
  assert.deepEqual([...used].filter((s) => !TH[s]), []);
  assert.deepEqual(Object.keys(TH).filter((s) => !used.has(s)), []);
});

test("pages: Thai keeps the same placeholders", () => {
  for (const [en, th] of Object.entries(TH)) assert.deepEqual(th.match(/\{\d\}/g), en.match(/\{\d\}/g), en);
});

test("pages: no inline scripts, because the content security policy blocks them", () => {
  assert.match(read("_headers"), /script-src 'self';/);
  for (const f of pages) assert.doesNotMatch(read(f), /<script(?![^>]*\ssrc=)|\son\w+=|javascript:/i, f);
});

test("bot: both languages have the same messages", () => {
  assert.deepEqual(Object.keys(TEXT.th), Object.keys(TEXT.en));
});
