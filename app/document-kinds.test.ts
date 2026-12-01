import { expect, test } from "vitest";

import { categoryFor, DOCUMENT_KINDS } from "./document-kinds";

test("a suggestion picks its category, whatever the case or spacing", () => {
  expect(categoryFor("KTP")).toBe("personal");
  expect(categoryFor("  kartu bpjs kesehatan ")).toBe("medical");
  expect(categoryFor("Sertifikat tanah (SHM)")).toBe("legal");
});

test("anything typed freely leaves the category to the person", () => {
  expect(categoryFor("Villa rental 2026")).toBeNull();
  expect(categoryFor("")).toBeNull();
});

test("no suggestion is listed under two categories", () => {
  const all = Object.values(DOCUMENT_KINDS).flat().map((k) => k.toLowerCase());
  expect(new Set(all).size).toBe(all.length);
});
