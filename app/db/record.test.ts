/**
 * The Record screen's data, and the one value it must never hand over by
 * accident.
 *
 * The masking assertion is the point of this file. CLAUDE.md: masked in the
 * interface means absent from the payload. A test that checked the screen hid
 * the number would pass against a payload that carried it.
 */

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  findRecordView,
  revealIdentifier,
  saveFields,
  saveExtraction,
  saveProposals,
} from "../record.server";
import { DOCUMENT, FIXTURE_KEY, USER } from "./fixture";
import { closeTestDatabase, owner, prepareTestDatabase } from "./test-harness";

let asUser: typeof import("../db.server").asUser;

beforeAll(async () => {
  await prepareTestDatabase();

  const dir = await mkdtemp(join(tmpdir(), "safehouse-record-"));
  // The key the fixture sealed its identifiers under, so a reveal can open one.
  await writeFile(join(dir, "key"), FIXTURE_KEY.toString("hex"));
  process.env.SAFEHOUSE_KEY_FILE = join(dir, "key");
  process.env.SAFEHOUSE_STORAGE_DIR = dir;

  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.TEST_DATABASE_NAME ?? "safehouse_test"}`;
  url.username = "safehouse_app";
  url.password = process.env.APP_DB_PASSWORD!;
  process.env.APP_DATABASE_URL = url.toString();

  ({ asUser } = await import("../db.server"));
}, 60_000);

afterAll(async () => {
  // Put back what these tests changed, so the fixture stays the fixture.
  await owner()`
    update documents
    set expires_on = '2029-01-31', place_of_issue = 'Fixture City',
        confirmed_fields = '[]'::jsonb
    where id = ${DOCUMENT.mayaPassport}
  `;
  await owner()`delete from activity_events where action = 'field.revealed'`;
  await closeTestDatabase();
});

describe("what the screen is given", () => {
  test("the record, its current version, its pages and its version stack", async () => {
    const view = await asUser(USER.maya, (db) =>
      findRecordView(db, DOCUMENT.mayaPassport),
    );

    expect(view?.title).toBe("Passport");
    expect(view?.category).toBe("personal");
    expect(view?.subcategory).toBe("Passports");
    expect(view?.ownerName).toBe("Maya Adeyemi");
    expect(view?.document.versionNo).toBe(2);
    expect(view?.document.isCurrent).toBe(true);
    expect(view?.pages).toHaveLength(1);
    // The superseded passport is still there, behind the current one (D20).
    expect(view?.versions.map((v) => v.versionNo)).toEqual([2, 1]);
  });

  test("a multi-page document lists its pages in order", async () => {
    const view = await asUser(USER.priya, (db) =>
      findRecordView(db, DOCUMENT.householdDeed),
    );

    expect(view?.pages.map((p) => p.pageNo)).toEqual([1, 2]);
  });

  test("a document the viewer may not see is not there at all", async () => {
    const view = await asUser(USER.maya, (db) =>
      findRecordView(db, DOCUMENT.ivyCounselling),
    );

    expect(view).toBeNull();
  });

  test("a per-record grant shows the document without its owner", async () => {
    // Open question 4, as it reads on this screen: Sam reaches the will by
    // name and reaches nothing that says whose it is (D17).
    const view = await asUser(USER.sam, (db) =>
      findRecordView(db, DOCUMENT.roseWill),
    );

    expect(view?.title).toBe("Last will");
    expect(view?.ownerName).toBeNull();
  });
});

describe("the masked field", () => {
  test("the payload does not contain the passport number anywhere", async () => {
    // The whole rule in one assertion. Serialising the view and searching it
    // catches a field added later that carries the value along by accident.
    const view = await asUser(USER.maya, (db) =>
      findRecordView(db, DOCUMENT.mayaPassport),
    );

    expect(view?.document.hasIdentifier).toBe(true);
    expect(JSON.stringify(view)).not.toContain("FIXTURE-PP-0001");
  });

  test("a number the reader quoted in a note is not in the payload, or stored, either", async () => {
    // The reader says where each proposal came from, raw string included. For
    // a masked field that note is the number by another route: past the
    // password check, past the log, and in the clear at rest (D35).
    const number = "ZZ/NOTE/4471";
    const proposal = {
      field: "identifier",
      value: number,
      note: `From "Policy Number" on page 2, printed as "${number}".`,
    };
    const [before] = await owner()`select extraction from documents where id = ${DOCUMENT.mayaPassport}`;
    try {
      await asUser(USER.maya, (db) => saveExtraction(db, DOCUMENT.mayaPassport, { proposals: [proposal], facts: [] }));
      const [row] = await owner()`select extraction::text as text from documents where id = ${DOCUMENT.mayaPassport}`;
      expect(row.text).not.toContain(number);

      // A row written before this rule existed: the note is still there.
      await owner()`
        update documents set extraction = ${JSON.stringify({ proposals: [{ ...proposal, value: undefined, masked: true }] })}::text::jsonb
        where id = ${DOCUMENT.mayaPassport}
      `;
      const view = await asUser(USER.maya, (db) => findRecordView(db, DOCUMENT.mayaPassport));
      expect(JSON.stringify(view)).not.toContain(number);
    } finally {
      await owner()`update documents set extraction = ${JSON.stringify(before.extraction)}::text::jsonb where id = ${DOCUMENT.mayaPassport}`;
    }
  });

  test("revealing it returns the value", async () => {
    const value = await asUser(USER.maya, (db) =>
      revealIdentifier(db, DOCUMENT.mayaPassport),
    );

    expect(value).toBe("FIXTURE-PP-0001");
  });

  test("revealing it is written to the log before it answers", async () => {
    // D14 asked for this when identifiers sat readable in the database; D35
    // keeps it. A reveal that could not be recorded does not happen.
    await asUser(USER.maya, (db) => revealIdentifier(db, DOCUMENT.mayaPassport));

    const [row] = await owner()`
      select actor_user_id, subject_id from activity_events
      where action = 'field.revealed' order by at desc limit 1
    `;

    expect(row.actor_user_id).toBe(USER.maya);
    expect(row.subject_id).toBe(DOCUMENT.mayaPassport);
  });

  test("somebody who cannot see the document reveals nothing", async () => {
    const value = await asUser(USER.sam, (db) =>
      revealIdentifier(db, DOCUMENT.mayaPassport),
    );

    expect(value).toBeNull();
  });
});

describe("saving what a person typed", () => {
  test("a value typed by hand is confirmed by the act of typing it", async () => {
    await asUser(USER.maya, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { place_of_issue: "Fixture Town" }),
    );

    const view = await asUser(USER.maya, (db) =>
      findRecordView(db, DOCUMENT.mayaPassport),
    );

    expect(view?.document.placeOfIssue).toBe("Fixture Town");
    expect(view?.document.confirmedFields).toContain("place_of_issue");
  });

  test("a date is stored as a date", async () => {
    await asUser(USER.maya, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { expires_on: "2031-12-25" }),
    );

    const view = await asUser(USER.maya, (db) =>
      findRecordView(db, DOCUMENT.mayaPassport),
    );

    expect(view?.document.expiresOn).toBe("2031-12-25");
    expect(view?.document.confirmedFields).toContain("expires_on");
  });

  test("clearing a field clears its confirmation too", async () => {
    // "Nobody has said" and "somebody said it is nothing" must not look alike,
    // because only one of them is worth asking a reader to fill in.
    await asUser(USER.maya, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { place_of_issue: "" }),
    );

    const view = await asUser(USER.maya, (db) =>
      findRecordView(db, DOCUMENT.mayaPassport),
    );

    expect(view?.document.placeOfIssue).toBeNull();
    expect(view?.document.confirmedFields).not.toContain("place_of_issue");
  });

  test("a kind's own details are kept, confirmed, and cleared like any field", async () => {
    const [before] = await owner()`select details, confirmed_fields from documents where id = ${DOCUMENT.mayaPassport}`;
    await asUser(USER.maya, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { "detail.alamat": "Jl. Fiktif 1", "detail.agama": "KATOLIK", place_of_issue: "" }),
    );
    const saved = await asUser(USER.maya, (db) => findRecordView(db, DOCUMENT.mayaPassport));
    expect(saved?.document.details).toMatchObject({ "detail.alamat": "Jl. Fiktif 1", "detail.agama": "KATOLIK" });
    expect(saved?.document.confirmedFields).toEqual(expect.arrayContaining(["detail.alamat", "detail.agama"]));

    // Only what was given changes: the address emptied, the religion kept.
    await asUser(USER.maya, (db) => saveFields(db, DOCUMENT.mayaPassport, { "detail.alamat": "" }));
    const after = await asUser(USER.maya, (db) => findRecordView(db, DOCUMENT.mayaPassport));
    expect(after?.document.details["detail.agama"]).toBe("KATOLIK");
    expect(after?.document.details).not.toHaveProperty("detail.alamat");
    expect(after?.document.confirmedFields).not.toContain("detail.alamat");

    await owner()`update documents set details = ${before.details}, confirmed_fields = ${before.confirmed_fields} where id = ${DOCUMENT.mayaPassport}`;
  });

  test("a detail key that is not one is ignored, not written", async () => {
    const changed = await asUser(USER.maya, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { "detail.x'); drop table documents; --": "no", "expires_on; --": "no" }),
    );
    expect(changed).toBe(false);
  });

  test("somebody who cannot see the document changes nothing", async () => {
    await asUser(USER.sam, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { place_of_issue: "Elsewhere", "detail.alamat": "Elsewhere" }),
    );

    const [row] = await owner()`
      select place_of_issue from documents where id = ${DOCUMENT.mayaPassport}
    `;

    expect(row.place_of_issue).toBeNull();
  });

  test("says whether anything was saved, so the screen does not claim it was", async () => {
    // Sam sees the permit through his grant and may not change it: a refused
    // update is zero rows, not an error, and "Saved." would be a lie.
    const refused = await asUser(USER.sam, (db) =>
      saveFields(db, DOCUMENT.halePermit, { place_of_issue: "Elsewhere" }),
    );
    const visible = await asUser(USER.sam, (db) => findRecordView(db, DOCUMENT.halePermit));
    const allowed = await asUser(USER.maya, (db) =>
      saveFields(db, DOCUMENT.mayaPassport, { place_of_issue: "" }),
    );

    expect(visible).not.toBeNull();
    expect([refused, allowed]).toEqual([false, true]);
  });
});

describe("the number at rest (D35)", () => {
  async function stored(documentId: string) {
    const [row] = await owner()`
      select identifier, identifier_sealed, identifier_fp, identifier_last4_fp
      from documents where id = ${documentId}
    `;
    return row;
  }

  test("the database holds no readable number, anywhere in the documents table", async () => {
    const rows = await owner()`select to_jsonb(d)::text as row from documents d`;
    const dump = rows.map((row) => row.row as string).join(" ");

    expect(dump).not.toMatch(/FIXTURE-(PP|DL|POL|PERMIT)-/);
    // bytea renders as hex in json; the number's own bytes are not in there either.
    expect(dump).not.toContain(Buffer.from("FIXTURE-PP-0001").toString("hex"));
  });

  test("a number typed by hand is sealed, fingerprinted, and opens again", async () => {
    try {
      await asUser(USER.maya, (db) =>
        saveFields(db, DOCUMENT.mayaPassport, { identifier: " zz 998877 " }),
      );

      const row = await stored(DOCUMENT.mayaPassport);
      expect(row.identifier).toBeNull();
      expect(row.identifier_sealed).not.toBeNull();
      expect(row.identifier_fp).not.toBeNull();
      expect(row.identifier_last4_fp).not.toBeNull();

      const value = await asUser(USER.maya, (db) => revealIdentifier(db, DOCUMENT.mayaPassport));
      expect(value).toBe("zz 998877");
    } finally {
      await asUser(USER.maya, (db) =>
        saveFields(db, DOCUMENT.mayaPassport, { identifier: "FIXTURE-PP-0001" }),
      );
    }
  });

  test("clearing it clears all three columns", async () => {
    try {
      await asUser(USER.maya, (db) => saveFields(db, DOCUMENT.mayaPassport, { identifier: "" }));

      const row = await stored(DOCUMENT.mayaPassport);
      expect([row.identifier_sealed, row.identifier_fp, row.identifier_last4_fp]).toEqual([null, null, null]);

      const view = await asUser(USER.maya, (db) => findRecordView(db, DOCUMENT.mayaPassport));
      expect(view?.document.hasIdentifier).toBe(false);
    } finally {
      await asUser(USER.maya, (db) =>
        saveFields(db, DOCUMENT.mayaPassport, { identifier: "FIXTURE-PP-0001" }),
      );
    }
  });

  test("a number the reader proposed is sealed too", async () => {
    try {
      await asUser(USER.maya, (db) =>
        saveProposals(db, DOCUMENT.mayaDrivingLicence, [{ field: "identifier", value: "DL5544" }]),
      );

      expect((await stored(DOCUMENT.mayaDrivingLicence)).identifier).toBeNull();
      const value = await asUser(USER.maya, (db) => revealIdentifier(db, DOCUMENT.mayaDrivingLicence));
      expect(value).toBe("DL5544");
    } finally {
      await asUser(USER.maya, (db) =>
        saveProposals(db, DOCUMENT.mayaDrivingLicence, [{ field: "identifier", value: "FIXTURE-DL-0003" }]),
      );
    }
  });

  test("nothing can write the old column in the clear any more", async () => {
    const error = await owner()`
      update documents set identifier = 'X1' where id = ${DOCUMENT.mayaPassport}
    `.catch((e: { code?: string }) => e.code);
    expect(error).toBe("23514");
  });
});
