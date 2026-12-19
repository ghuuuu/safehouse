/**
 * What the reader proposes, and — more to the point — what it refuses to.
 *
 * The engine itself is a binary that is not on a developer's laptop, so these
 * cover the parts that decide whether a value is trustworthy: which MRZ fields
 * the check digits actually cover, and how little is guessed from loose text.
 * The engine is exercised in the container.
 */

import { describe, expect, test } from "vitest";

import { parse } from "mrz";

import { mrzFromText, normaliseDate, proposalsFromMrz, proposalsFromText, stripVariants } from "./ocr.server";

describe("a strip read with one character too many or too few", () => {
  // A made-up passport. Tesseract read "9106248" as "91O06248": one letter
  // too many, a 45-long line, and the whole strip was thrown away.
  const NAME = "P<IDNCONTOH<<SITI<RAHAYU<<<<<<<<<<<<<<<<<<<<";
  const LINE = "X1234567<7IDN9106248F3105157<<<<<<<<<<<<<<00";
  const firstValid = (lines: string[]) => stripVariants(lines).map((s) => parse(s, { autocorrect: true })).find((r) => r.valid);

  test("one stray letter is taken out, and the check digits say which", () => {
    expect(firstValid([NAME, "X1234567<7IDN91O06248F3105157<<<<<<<<<<<<<<00"])?.fields.birthDate).toBe("910624");
  });

  test("one lost filler is put back", () => {
    expect(firstValid([NAME, LINE.replace("<<<<<<<<<<<<<<00", "<<<<<<<<<<<<<00")])?.fields.documentNumber).toBe("X1234567");
  });

  test("a name line read long or short at its fillers still fits", () => {
    expect(firstValid([NAME + "<<", LINE])?.valid).toBe(true);
    expect(firstValid([NAME.slice(0, 40), LINE])?.valid).toBe(true);
  });

  test("a misread digit is not repaired into a different, valid passport", () => {
    // 9 for 8 in the birth date's check digit: every single removal or insertion
    // still fails a check, so nothing is offered.
    expect(firstValid([NAME, LINE.replace("9106248", "9106249")])).toBeUndefined();
  });
});

describe("a strip among a page reader's lines (D52)", () => {
  const NAME = "P<IDNCONTOH<<SITI<RAHAYU<<<<<<<<<<<<<<<<<<<<";
  const LINE = "X1234567<7IDN9106248F3105157<<<<<<<<<<<<<<00";

  test("found among the page's other lines, with | read as I", () => {
    const page = ["PASPOR / PASSPORT", "2A11JC1234-ABC JAKARTA SELATAN", NAME.replace(/I/g, "|"), LINE.replace("IDN", "1DN")].join("\n");
    expect(mrzFromText(page)?.fields).toMatchObject({ documentNumber: "X1234567", birthDate: "910624", lastName: "CONTOH", firstName: "SITI RAHAYU" });
  });

  test("a name line cut off at the photo's edge still checks the numbers, but proposes no name", () => {
    const fields = mrzFromText(["P<IDNCONTOH<<SITI<RAHAY", LINE].join("\n"))?.fields;
    expect(fields).toMatchObject({ documentNumber: "X1234567", expirationDate: "310515" });
    expect(fields?.firstName).toBeUndefined();
    expect(fields?.lastName).toBeUndefined();
  });

  test("nothing when the digits do not check out", () => {
    expect(mrzFromText([NAME, LINE.replace("9106248", "9106249")].join("\n"))).toBeNull();
  });
});

/** A fictional strip, in the shape a TD3 passport carries. */
const FIELDS = {
  documentType: "P",
  issuingState: "ZZZ",
  lastName: "ADEYEMI",
  firstName: "MAYA",
  documentNumber: "FX1234567",
  nationality: "ZZZ",
  birthDate: "790722",
  sex: "female",
  expirationDate: "310131",
};

function proposed(fields: Record<string, string>) {
  return Object.fromEntries(
    proposalsFromMrz(fields).map((p) => [p.field, p]),
  );
}

describe("what a passport strip offers", () => {
  test("the number and the expiry, both marked verified", () => {
    const p = proposed(FIELDS);

    expect(p.identifier.value).toBe("FX1234567");
    expect(p.identifier.verified).toBe(true);
    expect(p.expires_on.value).toBe("2031-01-31");
    expect(p.expires_on.verified).toBe(true);
  });

  test("the name is a printed detail, offered unchecked, and never whose the document is", () => {
    // No check digit covers a name (ICAO 9303). Whose the document is was
    // chosen by a person before it was read; the name printed on it is a
    // detail like a KTP's Nama, offered with a note and never verified (D51).
    const proposals = proposalsFromMrz(FIELDS);
    const p = proposed(FIELDS);

    expect(proposals.map((x) => x.field)).not.toContain("ownerId");
    expect(p["detail.nama"].value).toMatch(/ADEYEMI/);
    expect(p["detail.nama"].verified).toBe(false);
    expect(p["detail.nama"].note).toMatch(/no check digit/i);
  });

  test("the birth date is checked by its own digit; sex and nationality are not", () => {
    const p = proposed({ ...FIELDS, birthDate: "910624", sex: "female", nationality: "IDN" });

    expect(p["detail.tanggal_lahir"]).toMatchObject({ value: "1991-06-24", verified: true });
    expect(p["detail.jenis_kelamin"]).toMatchObject({ value: "PEREMPUAN", verified: false });
    expect(p["detail.kewarganegaraan"]).toMatchObject({ value: "INDONESIA", verified: false });
  });

  test("the issuing state is offered, and marked unchecked", () => {
    const p = proposed(FIELDS);

    expect(p.issuer_country.value).toBe("ZZZ");
    expect(p.issuer_country.verified).toBe(false);
    expect(p.issuer_country.note).toMatch(/no check digit/i);
  });

  test("a number ending in zero is flagged even though it passed", () => {
    // `<` and `0` are both worth zero in the arithmetic, so a trailing filler
    // misread as a zero validates exactly as happily as the real thing.
    const p = proposed({ ...FIELDS, documentNumber: "FX1234560" });

    expect(p.identifier.verified).toBe(true);
    expect(p.identifier.note).toMatch(/zero/i);
  });

  test("a number not ending in zero carries no such warning", () => {
    expect(proposed(FIELDS).identifier.note).toBeUndefined();
  });

  test("an expiry is never read as more than twenty years ahead", () => {
    // Two digits of year, so the century is inferred. No passport runs for
    // decades, but an expired one is filed all the time: '85 is 1985, and a
    // passport that ran out in '15 ran out in 2015, not 2115.
    const year = (yy: string) => proposed({ ...FIELDS, expirationDate: `${yy}0131` }).expires_on.value;
    const now = new Date().getFullYear();
    const yy = (y: number) => String(y % 100).padStart(2, "0");

    expect(year("85")).toBe("1985-01-31");
    expect(year(yy(now - 11))).toBe(`${now - 11}-01-31`);
    expect(year(yy(now + 10))).toBe(`${now + 10}-01-31`);
    expect(year(yy(now + 21))).toBe(`${now + 21 - 100}-01-31`);
  });

  test("nonsense in a date field is dropped rather than offered", () => {
    const p = proposed({ ...FIELDS, expirationDate: "319999" });

    expect(p.expires_on).toBeUndefined();
  });

  test("an empty strip offers nothing", () => {
    expect(proposalsFromMrz({})).toEqual([]);
  });
});

describe("what loose text offers", () => {
  test("a date the document labels as its expiry", () => {
    const [proposal] = proposalsFromText(
      "ACME Insurance\nPolicy 99881\nThis policy expires on 2027-03-14.\n",
    );

    expect(proposal.value).toBe("2027-03-14");
    expect(proposal.verified).toBe(false);
    expect(proposal.note).toMatch(/check it/i);
  });

  test.each([
    ["Valid until 14/03/2027", "2027-03-14"],
    ["Expiry date: 14 March 2027", "2027-03-14"],
    ["Use before 14.03.2027", "2027-03-14"],
  ])("reads %s", (text, expected) => {
    expect(proposalsFromText(text)[0]?.value).toBe(expected);
  });

  test("a page full of dates with no expiry among them offers nothing", () => {
    // Taking every date and picking the latest produces a confident wrong
    // answer, and a confident wrong renewal date is the failure this whole
    // design is arranged to avoid.
    const proposals = proposalsFromText(
      "Statement period 01/08/2026 to 31/08/2026. Printed 02/09/2026. Page 1 of 4.",
    );

    expect(proposals).toEqual([]);
  });

  test("an ambiguous day-month pair is left to a person", () => {
    // 03/04 could be either way round. Guessing is worse than not answering.
    expect(proposalsFromText("Expires 03/04/2027")[0]?.value).toBe("2027-04-03");
  });

  test("empty text offers nothing", () => {
    expect(proposalsFromText("")).toEqual([]);
  });

  test.each(["Valid until 38/06/2027", "Expires 31/02/2027", "Expires 2027-13-40", "Expiry 32 March 2027"])(
    "a date no calendar has is not offered: %s",
    (text) => {
      // A misread digit made 2027-06-38, which the database refuses as a date:
      // "Read it from the scan" failed outright instead of offering nothing.
      expect(proposalsFromText(text)).toEqual([]);
    },
  );
});

describe("a date as the vault stores it", () => {
  test.each([
    ["14/03/2027", "2027-03-14"],
    ["14.03.27", "2027-03-14"],
    ["14 March 2027", "2027-03-14"],
    ["2028-02-29", "2028-02-29"],
    ["29/02/2027", null],
    ["2027-00-10", null],
    ["no date", null],
  ])("%s is %s", (raw, expected) => {
    expect(normaliseDate(raw)).toBe(expected);
  });
});

describe("a renewal date is not an expiry date", () => {
  test("it is not offered as one", () => {
    // They usually coincide and they are not the same fact: a policy can renew
    // automatically on a date its cover does not end on. Mapping one to the
    // other puts a wrong date behind a reminder, quietly. The renewal date is
    // quoted as a fact instead, with the insurer's own label (terms.server.ts).
    expect(proposalsFromText("Renewal date 14.03.2027")).toEqual([]);
  });
});
