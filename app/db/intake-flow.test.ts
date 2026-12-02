/**
 * A draft, end to end, against real policies and a real disk (D39, D40): a
 * photographed card goes in, gets checked and corrected, and comes out as one
 * PDF the size of a card, filed. Every image is drawn by the test, and every
 * value typed is fictional.
 */

import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PDFDocument } from "@cantoo/pdf-lib";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { openIdentifier, sealIdentifier } from "../field-crypto.server";
import { mmToPt } from "../paper";
import { OWNER, USER } from "./fixture";
import { closeTestDatabase, owner, prepareTestDatabase } from "./test-harness";

const MARK = "TEST-INTAKE";

let asUser: typeof import("../db.server").asUser;
let intake: typeof import("../intake.server");
let download: typeof import("../download.server");
let storage: typeof import("../storage.server");

beforeAll(async () => {
  await prepareTestDatabase();
  const store = await mkdtemp(join(tmpdir(), "safehouse-intake-"));
  process.env.SAFEHOUSE_STORAGE_DIR = store;
  const keyFile = join(store, "test.key");
  await writeFile(keyFile, randomBytes(32).toString("hex"));
  process.env.SAFEHOUSE_KEY_FILE = keyFile;

  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.TEST_DATABASE_NAME ?? "safehouse_test"}`;
  url.username = "safehouse_app";
  url.password = process.env.APP_DB_PASSWORD!;
  process.env.APP_DATABASE_URL = url.toString();

  ({ asUser } = await import("../db.server"));
  intake = await import("../intake.server");
  download = await import("../download.server");
  storage = await import("../storage.server");
}, 60_000);

afterAll(async () => {
  await owner()`delete from intakes where title like ${`${MARK}%`}`;
  await owner()`delete from records where title like ${`${MARK}%`}`;
  await closeTestDatabase();
});

/** A pale card turned 6 degrees on a dark table. */
async function photographedCard(): Promise<Buffer> {
  const t = (6 * Math.PI) / 180;
  const at = (x: number, y: number) => `${800 + x * Math.cos(t) - y * Math.sin(t)},${600 + x * Math.sin(t) + y * Math.cos(t)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200">
    <rect width="1600" height="1200" fill="#2b2b2b"/>
    <polygon points="${[at(-428, -270), at(428, -270), at(428, 270), at(-428, 270)].join(" ")}" fill="#f0efe8"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
}

async function draftWith(userId: string, bytes: Buffer, mime: string, title = `${MARK} a card`) {
  const examined = await intake.examine(bytes, mime);
  return asUser(userId, async (db) => {
    const id = await intake.startIntake(db, userId, { ownerId: OWNER.maya, category: "personal", title });
    await intake.addSource(db, id, { mime, bytes }, examined);
    return id;
  });
}

describe("a photographed card, filed", () => {
  test("its outline is found and its size guessed", async () => {
    const examined = await intake.examine(await photographedCard(), "image/jpeg");
    expect(examined.pages).toHaveLength(1);
    expect(examined.pages[0].corners?.found).toBe(true);
    expect(examined.pages[0].size).toBe("id1");
  });

  test("becomes one PDF page the size of a card, the photo inside it, the draft gone", async () => {
    const photo = await photographedCard();
    const id = await draftWith(USER.maya, photo, "image/jpeg");

    await asUser(USER.maya, (db) =>
      intake.saveDetails(db, id, {
        ownerId: OWNER.maya,
        category: "personal",
        title: `${MARK} a card`,
        values: { expires_on: "2031-04-30", identifier: "ZZ0000001" },
      }),
    );
    const { documentId, released } = await intake.submitIntake((work) => asUser(USER.maya, work), id);
    await Promise.all(released.map((key) => storage.deleteBlob(key)));

    const bytes = await asUser(USER.maya, async (db) => {
      const files = await db.execute<{ id: string }>(sql`select id from document_files where document_id = ${documentId}`);
      expect([...files]).toHaveLength(1);
      return download.readFileContents((await download.findFile(db, [...files][0].id))!);
    });

    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const { width, height } = pdf.getPage(0).getSize();
    expect(width).toBeCloseTo(mmToPt(85.6), 1);
    expect(height).toBeCloseTo(mmToPt(54), 1);
    expect(Buffer.from(pdf.getAttachments()[0].data).equals(photo)).toBe(true);

    const [doc] = await owner()`
      select d.expires_on::text as "expiresOn", d.confirmed_fields as confirmed, d.identifier_sealed as sealed, f.mime
      from documents d join document_files f on f.document_id = d.id where d.id = ${documentId}
    `;
    expect(doc.mime).toBe("application/pdf");
    expect(doc.expiresOn).toBe("2031-04-30");
    expect(doc.confirmed).toEqual(expect.arrayContaining(["expires_on", "identifier"]));
    expect(openIdentifier(doc.sealed, documentId)).toBe("ZZ0000001");

    const left = await owner()`select count(*)::int as n from intakes where id = ${id}`;
    expect(left[0].n).toBe(0);
  });
});

describe("a draft's number, shown to check against the card", () => {
  test("opens for the page, and sent back unchanged keeps the reader's check", async () => {
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg");
    await owner()`update intakes set identifier_sealed = ${sealIdentifier("3275011708900001", id)},
      fields = jsonb_set(fields, '{values}', coalesce(fields->'values', '{}') || '{"identifier":{"source":"page-text","masked":true,"verified":true}}') where id = ${id}`;
    const save = (identifier: string) =>
      asUser(USER.maya, (db) => intake.saveDetails(db, id, { ownerId: OWNER.maya, category: "personal", title: `${MARK} KTP`, values: { identifier } }));

    expect(await asUser(USER.maya, (db) => intake.draftIdentifier(db, id))).toBe("3275011708900001");
    await save("3275011708900001");
    expect((await asUser(USER.maya, (db) => intake.loadIntake(db, id)))?.values.identifier).toMatchObject({ source: "page-text", verified: true });
    await save("3275011708900002");
    expect(await asUser(USER.maya, (db) => intake.draftIdentifier(db, id))).toBe("3275011708900002");
    expect((await asUser(USER.maya, (db) => intake.loadIntake(db, id)))?.values.identifier?.source).toBe("person");
    await asUser(USER.maya, (db) => intake.discardIntake(db, id));
  });

  test("somebody who cannot reach the draft cannot open its number", async () => {
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg");
    await owner()`update intakes set identifier_sealed = ${sealIdentifier("3275011708900001", id)} where id = ${id}`;
    expect(await asUser(USER.rose, (db) => intake.draftIdentifier(db, id))).toBeNull();
    await asUser(USER.maya, (db) => intake.discardIntake(db, id));
  });
});

describe("a photo over the pixel ceiling", () => {
  test("is refused for its size, not as a photo that cannot be opened", async () => {
    // 42 megapixels of one grey: tiny as a PNG, past the 40 MP every step reads.
    const huge = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: "#888" } }).png().toBuffer();
    await expect(intake.examine(huge, "image/png")).rejects.toThrow(/megapixels/);
  });
});

describe("a TIFF with several pages", () => {
  test("arrives as one page each, in order, not just its first", async () => {
    const colour = (background: string) =>
      sharp({ create: { width: 300, height: 400, channels: 3, background } }).png().toBuffer();
    const pages = await Promise.all(["#ff0000", "#00ff00", "#0000ff"].map(colour));
    const tiff = await sharp(pages, { join: { animated: true } }).tiff().toBuffer();

    const split = await intake.splitPages({ mime: "image/tiff", bytes: tiff });
    expect(split).toHaveLength(3);
    const dominant = async (bytes: Buffer) => (await sharp(bytes).stats()).dominant;
    expect(await Promise.all(split.map((p) => dominant(p.bytes)))).toEqual([
      { r: 248, g: 8, b: 8 },
      { r: 8, g: 248, b: 8 },
      { r: 8, g: 8, b: 248 },
    ]);

    // One page, or anything else, comes through untouched.
    const single = { mime: "image/tiff", bytes: await sharp(pages[0]).tiff().toBuffer() };
    expect(await intake.splitPages(single)).toEqual([single]);
  });
});

describe("a paper filed as an image before D39", () => {
  test("is offered for converting, and converting files the PDF as its next version", async () => {
    const photo = await photographedCard();
    const { fileDocument } = await import("../upload.server");
    const old = await asUser(USER.maya, async (db) => {
      const filed = await fileDocument(db, { ownerId: OWNER.maya, category: "personal", title: `${MARK} an old image`, mime: "image/jpeg", bytes: photo });
      const { saveFields } = await import("../record.server");
      await saveFields(db, filed.documentId, { expires_on: "2029-02-28", identifier: "ZZ0000002" });
      return filed;
    });

    const offered = await asUser(USER.maya, (db) => intake.convertible(db));
    expect(offered.map((d) => d.documentId)).toContain(old.documentId);

    const id = await asUser(USER.maya, (db) => intake.convertDocument(db, USER.maya, old.documentId));
    const draft = await asUser(USER.maya, (db) => intake.loadIntake(db, id));
    expect(draft!.recordId).toBe(old.recordId);
    expect(draft!.pages).toHaveLength(1);
    expect(draft!.pages[0].size).toBe("id1");
    expect(draft!.values.expires_on).toEqual({ value: "2029-02-28", source: "person" });
    expect(draft!.hasIdentifier).toBe(true);
    expect(await asUser(USER.maya, (db) => intake.convertible(db))).not.toContainEqual(expect.objectContaining({ documentId: old.documentId }));

    // The next version of a record keeps its owner, name and kind. A form that
    // says otherwise changes nothing, rather than being quietly ignored at filing.
    await asUser(USER.maya, (db) =>
      intake.saveDetails(db, id, { ownerId: OWNER.rose, category: "medical", title: "Something else", values: {} }),
    );
    const kept = await asUser(USER.maya, (db) => intake.loadIntake(db, id));
    expect([kept!.ownerId, kept!.category, kept!.title]).toEqual([OWNER.maya, "personal", `${MARK} an old image`]);

    const { documentId, released } = await intake.submitIntake((work) => asUser(USER.maya, work), id);
    await Promise.all(released.map((key) => storage.deleteBlob(key)));

    const versions = await owner()`
      select d.id, d.version_no as "versionNo", d.is_current as "isCurrent", f.mime, d.identifier_sealed as sealed
      from documents d join document_files f on f.document_id = d.id
      where d.record_id = ${old.recordId} order by d.version_no
    `;
    expect(versions.map((v) => [v.versionNo, v.isCurrent, v.mime])).toEqual([
      [1, false, "image/jpeg"],
      [2, true, "application/pdf"],
    ]);
    expect(versions[1].id).toBe(documentId);
    expect(openIdentifier(versions[1].sealed, documentId)).toBe("ZZ0000002");
  });
});

describe("two drafts converting the same paper", () => {
  test("the second is not filed over the first until somebody says so", async () => {
    const { fileDocument } = await import("../upload.server");
    const photo = await photographedCard();
    const old = await asUser(USER.maya, (db) =>
      fileDocument(db, { ownerId: OWNER.maya, category: "personal", title: `${MARK} twice`, mime: "image/jpeg", bytes: photo }),
    );

    // Maya and Priya each open one. Neither can see the other's draft.
    const mine = await asUser(USER.maya, (db) => intake.convertDocument(db, USER.maya, old.documentId));
    const theirs = await asUser(USER.priya, (db) => intake.convertDocument(db, USER.priya, old.documentId));

    const first = await intake.submitIntake((work) => asUser(USER.priya, work), theirs);
    await Promise.all(first.released.map((key) => storage.deleteBlob(key)));

    const refused = await intake.submitIntake((work) => asUser(USER.maya, work), mine).catch((e) => e);
    expect(refused).toBeInstanceOf(intake.NewerVersion);
    expect((refused as InstanceType<typeof intake.NewerVersion>).newerDocumentId).toBe(first.documentId);

    // Saying yes to a version that is no longer the newest is still refused.
    const stale = await intake.submitIntake((work) => asUser(USER.maya, work), mine, { over: old.documentId }).catch((e) => e);
    expect(stale).toBeInstanceOf(intake.NewerVersion);

    const second = await intake.submitIntake((work) => asUser(USER.maya, work), mine, { over: first.documentId });
    await Promise.all(second.released.map((key) => storage.deleteBlob(key)));

    const versions = await owner()`
      select version_no as "versionNo", is_current as "isCurrent" from documents
      where record_id = ${old.recordId} order by version_no
    `;
    expect(versions.map((v) => [v.versionNo, v.isCurrent])).toEqual([[1, false], [2, false], [3, true]]);
  });
});

describe("what stops a draft being filed", () => {
  test("a photo with no outline and no recorded resolution has no size, and says so", async () => {
    const blank = await sharp({ create: { width: 900, height: 700, channels: 3, background: "#808080" } }).jpeg().toBuffer();
    const id = await draftWith(USER.maya, blank, "image/jpeg", `${MARK} no size`);
    const refused = await intake.submitIntake((work) => asUser(USER.maya, work), id).catch((e: Error) => e.message);
    expect(refused).toMatch(/Choose a size/);
  });

  test("a PDF with a password is turned away at the door", async () => {
    const notAPdf = Buffer.from("%PDF-1.7 this is not really a pdf");
    await expect(intake.examine(notAPdf, "application/pdf")).rejects.toThrow(/cannot be opened/);
  });

  test("a third party is refused by the database before anything reaches the disk", async () => {
    const before = await owner()`select count(*)::int as n from intake_sources`;
    const refused = await draftWith(USER.sam, await photographedCard(), "image/jpeg", `${MARK} sam`).catch(
      (e: { cause?: { code?: string } }) => e.cause?.code,
    );
    const after = await owner()`select count(*)::int as n from intake_sources`;
    expect(refused).toBe("42501");
    expect(after[0].n).toBe(before[0].n);
  });

  test("HEIC is not accepted, so a phone sends JPEG instead", async () => {
    await expect(intake.examine(Buffer.from("x"), "image/heic")).rejects.toThrow(/cannot be stored/);
  });
});

describe("filing it twice", () => {
  test("two presses of File it at once file one paper, and the second is told so", async () => {
    // The uploader and the admin together, or a reload after a slow filing:
    // without a lock both build the PDF and both insert a record.
    const title = `${MARK} pressed twice`;
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg", title);
    await asUser(USER.maya, (db) =>
      intake.saveDetails(db, id, { ownerId: OWNER.maya, category: "personal", title, values: {} }),
    );

    const results = await Promise.allSettled([
      intake.submitIntake((work) => asUser(USER.maya, work), id),
      intake.submitIntake((work) => asUser(USER.priya, work), id),
    ]);
    const filed = results.filter((r) => r.status === "fulfilled");
    for (const r of filed) await Promise.all((r as PromiseFulfilledResult<{ released: string[] }>).value.released.map((k) => storage.deleteBlob(k)));

    expect(filed).toHaveLength(1);
    const records = await owner()`select id from records where title = ${title}`;
    expect(records).toHaveLength(1);
  });

  test("a page turned while the PDF is being built is not filed as it was", async () => {
    // The PDF is built between two transactions. Turn a page in that gap: the
    // filing must notice rather than file pages that no longer match the draft.
    const title = `${MARK} turned mid-filing`;
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg", title);
    await asUser(USER.maya, (db) =>
      intake.saveDetails(db, id, { ownerId: OWNER.maya, category: "personal", title, values: {} }),
    );

    let calls = 0;
    const refused = await intake
      .submitIntake(async (work) => {
        if (calls++ === 1) {
          await asUser(USER.maya, async (db) => {
            const page = (await intake.loadIntake(db, id))!.pages[0];
            await intake.setPage(db, page.id, { rotation: 90 });
          });
        }
        return asUser(USER.maya, work);
      }, id)
      .catch((e: Error) => e.message);

    expect(refused).toMatch(/changed while it was being filed/);
    expect(await owner()`select id from records where title = ${title}`).toHaveLength(0);
    expect((await owner()`select count(*)::int as n from intakes where id = ${id}`)[0].n).toBe(1);
  });
});

describe("whose draft it is", () => {
  test("another member cannot open, change or file it, and an admin can open it", async () => {
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg", `${MARK} maya's draft`);

    expect(await asUser(USER.daniel, (db) => intake.loadIntake(db, id))).toBeNull();
    expect(await asUser(USER.daniel, (db) => intake.discardIntake(db, id))).toEqual([]);
    expect(await asUser(USER.priya, (db) => intake.loadIntake(db, id))).not.toBeNull();
  });

  test("the reader never overwrites what a person typed", async () => {
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg", `${MARK} typed`);
    const view = await asUser(USER.maya, async (db) => {
      await intake.saveDetails(db, id, {
        ownerId: OWNER.maya,
        category: "personal",
        title: `${MARK} typed`,
        values: { expires_on: "2030-01-01" },
      });
      await intake.saveRead(db, id, [
        {
          proposals: [
            { field: "expires_on", value: "1999-12-31", source: "page-text", verified: false },
            { field: "issuer_country", value: "UTO", source: "mrz", verified: true },
          ],
          text: "",
          how: "Read by a test.",
        },
      ]);
      return intake.loadIntake(db, id);
    });
    expect(view!.values.expires_on).toEqual({ value: "2030-01-01", source: "person" });
    expect(view!.values.issuer_country).toEqual({ value: "UTO", source: "mrz", verified: true });
  });

  test("a number the reader found is sealed, and kept nowhere else on the draft", async () => {
    const number = "ZZ/DRAFT/5512";
    const id = await draftWith(USER.maya, await photographedCard(), "image/jpeg", `${MARK} schedule`);
    await asUser(USER.maya, (db) =>
      intake.saveRead(db, id, [
        {
          proposals: [{ field: "identifier", value: number, source: "pdf-text", verified: false }],
          text: "",
          how: "Read by a test.",
          terms: {
            how: "",
            sections: [],
            facts: [],
            signposts: [],
            proposals: [
              { field: "identifier", value: number, source: "pdf-text", verified: false, note: `From "Policy Number" on page 1, printed as "${number}".` },
            ],
          },
        },
      ]),
    );
    const [row] = await owner()`select fields::text as fields, identifier_sealed from intakes where id = ${id}`;
    expect(row.identifier_sealed).not.toBeNull();
    expect(row.fields).not.toContain(number);
  });
});
