// What the reader proposes for one file: for testing the reader on fictional
// papers only. Prints values, so never point it at a real document.
// Run: npx tsx scripts/try-reader.ts <kind> <file>...
import { readFile } from "node:fs/promises";

import { readKind } from "../app/document-fields";
import { kindFromText } from "../app/kind-detect";
import { readDocument } from "../app/ocr.server";

const [kind, ...files] = process.argv.slice(2);
for (const file of files) {
  const bytes = await readFile(file);
  const mime = file.endsWith(".pdf") ? "application/pdf" : file.endsWith(".png") ? "image/png" : "image/jpeg";
  const started = Date.now();
  const read = await readDocument(bytes, mime);
  const title = kind === "-" ? (kindFromText(read.text)?.title ?? null) : kind;
  const byKind = readKind(title, read.text);
  console.log(`\n== ${file} as ${title} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  console.log("how:", read.how);
  for (const p of [...read.proposals, ...byKind]) console.log(`  ${p.field} = ${p.value}${p.verified ? " ✓" : ""}`);
}
if (process.env.SHOW_TEXT) {
  const { readPageText } = await import("../app/ocr.server");
  console.log((await readPageText(await readFile(files[0]))).slice(0, 3000));
}
