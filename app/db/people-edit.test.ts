/**
 * Changing the tree after somebody is in it: their details, a second parent
 * added with a child, links between people already here, and links ended or
 * removed.
 *
 * As in people.test.ts, the refusals are the point. A tree edge is read by
 * `family_circle`, so connecting two people is an access-control change and
 * removing a link takes access away; both belong to the administrator alone,
 * and `0021_person_edits.sql` is where that is enforced.
 *
 * Every write rolls back, so the fixture stays exactly as permissions.test.ts
 * counts it.
 */

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import type { VaultTransaction } from "../db.server";
import { addPerson, connectPeople, endLink, getPerson, removeLink, updatePerson } from "../people.server";
import { OWNER, USER } from "./fixture";
import { closeTestDatabase, prepareTestDatabase } from "./test-harness";

let asUser: typeof import("../db.server").asUser;

beforeAll(async () => {
  await prepareTestDatabase();

  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.TEST_DATABASE_NAME ?? "safehouse_test"}`;
  url.username = "safehouse_app";
  url.password = process.env.APP_DB_PASSWORD!;
  process.env.APP_DATABASE_URL = url.toString();

  ({ asUser } = await import("../db.server"));
}, 60_000);

afterAll(closeTestDatabase);

class Rollback<T> extends Error {
  constructor(readonly value: T) {
    super("rolling back a people-edit test");
  }
}

/** Runs the work as somebody and throws it away; a refusal comes back as its SQLSTATE. */
async function tryWrite<T>(userId: string, work: (db: VaultTransaction) => Promise<T>): Promise<{ value?: T; code?: string }> {
  try {
    await asUser(userId, async (db) => {
      throw new Rollback(await work(db));
    });
  } catch (error) {
    if (error instanceof Rollback) return { value: error.value as T };
    const cause = (error as { cause?: { code?: string } }).cause;
    return { code: cause?.code ?? String(error) };
  }
  throw new Error("unreachable: the rollback sentinel was swallowed");
}

const REFUSED = "42501";

async function edgeId(db: VaultTransaction, from: string, to: string, kind: "parent_of" | "spouse_of"): Promise<string> {
  const [row] = await db.execute<{ id: string }>(sql`
    select id from relationships where from_owner_id = ${from} and to_owner_id = ${to} and kind = ${kind}
  `);
  if (!row) throw new Error("no such edge in the fixture");
  return row.id;
}

async function edgesBetween(db: VaultTransaction, a: string, b: string) {
  const rows = await db.execute<{ from: string; to: string; kind: string; parentType: string | null; ended: boolean }>(sql`
    select from_owner_id as "from", to_owner_id as "to", kind, parent_type as "parentType", ended_on is not null as ended
    from relationships
    where (from_owner_id = ${a} and to_owner_id = ${b}) or (from_owner_id = ${b} and to_owner_id = ${a})
    order by kind, from_owner_id
  `);
  return [...rows];
}

describe("adding a child with both parents, and a parent with their partner", () => {
  test("a child can be given a second parent in the same step", async () => {
    const { value } = await tryWrite(USER.priya, async (db) => {
      const added = await addPerson(db, {
        givenName: "Fixture",
        familyName: "Twoparents",
        bornOn: null,
        link: { relation: "child_of", anchorOwnerId: OWNER.maya, parentType: "biological", otherParentOwnerId: OWNER.daniel },
      });
      if (!added.ok) throw new Error(added.problem);
      const rows = await db.execute<{ from: string; parentType: string }>(sql`
        select from_owner_id as "from", parent_type as "parentType" from relationships
        where to_owner_id = ${added.ownerId} and kind = 'parent_of' order by from_owner_id
      `);
      return [...rows];
    });

    // Both edges, of the one kind picked, so the child hangs from the couple.
    expect(value).toEqual([OWNER.maya, OWNER.daniel].sort().map((from) => ({ from, parentType: "biological" })));
  });

  test("the second parent cannot be the first one again", async () => {
    const { value } = await tryWrite(USER.priya, (db) =>
      addPerson(db, {
        givenName: "Fixture",
        familyName: "Same",
        bornOn: null,
        link: { relation: "child_of", anchorOwnerId: OWNER.maya, parentType: "biological", otherParentOwnerId: OWNER.maya },
      }),
    );
    expect(value).toEqual({ ok: false, problem: expect.stringMatching(/other parent/i) });
  });

  test("a new parent can be married to the parent already there", async () => {
    // Nadia's only recorded parent is Omar.
    const { value } = await tryWrite(USER.priya, async (db) => {
      const added = await addPerson(db, {
        givenName: "Fixture",
        familyName: "Mother",
        bornOn: null,
        link: { relation: "parent_of", anchorOwnerId: OWNER.nadia, parentType: "biological", spouseOfOwnerId: OWNER.omar },
      });
      if (!added.ok) throw new Error(added.problem);
      return {
        toNadia: (await edgesBetween(db, added.ownerId, OWNER.nadia)).map((e) => e.kind),
        toOmar: (await edgesBetween(db, added.ownerId, OWNER.omar)).map((e) => e.kind),
      };
    });
    expect(value).toEqual({ toNadia: ["parent_of"], toOmar: ["spouse_of"] });
  });
});

describe("editing somebody already in the household", () => {
  const changes = { givenName: "Rosalind", familyName: "Adeyemi", bornOn: "1952-03-01", diedOn: null, sex: "female" as const };

  test("the admin may correct a person's details, and the name shown follows", async () => {
    const { value } = await tryWrite(USER.priya, async (db) => {
      const result = await updatePerson(db, OWNER.rose, changes);
      return { result, person: await getPerson(db, OWNER.rose) };
    });
    expect(value?.result).toEqual({ ok: true });
    expect(value?.person).toMatchObject({
      givenName: "Rosalind",
      familyName: "Adeyemi",
      bornOn: "1952-03-01",
      sex: "female",
      displayName: "Rosalind Adeyemi",
    });
  });

  test("a blank name is refused before anything is written", async () => {
    const { value } = await tryWrite(USER.priya, (db) => updatePerson(db, OWNER.rose, { ...changes, givenName: "  " }));
    expect(value).toEqual({ ok: false, problem: expect.stringMatching(/name/i) });
  });

  test.each([
    ["an ordinary member", USER.maya],
    ["a third party", USER.sam],
  ])("%s may not, and nothing changes", async (_who, userId) => {
    const { value } = await tryWrite(userId, (db) => updatePerson(db, OWNER.rose, changes));
    expect(value).toEqual({ ok: false, problem: expect.any(String) });

    const name = await asUser(USER.priya, async (db) => (await getPerson(db, OWNER.rose))?.givenName);
    expect(name).not.toBe("Rosalind");
  });

  test("a person's links read from their side, with the other person named", async () => {
    const maya = await asUser(USER.priya, (db) => getPerson(db, OWNER.maya));
    const links = maya!.links.map((l) => `${l.role}:${l.otherOwnerId}:${l.parentType ?? "-"}:${l.ended}`).sort();
    expect(links).toEqual(
      [
        `parent:${OWNER.rose}:biological:false`,
        `parent:${OWNER.frank}:biological:false`,
        `spouse:${OWNER.daniel}:-:false`,
        `child:${OWNER.ivy}:biological:false`,
        `child:${OWNER.theo}:step:false`,
      ].sort(),
    );
    expect(maya!.links.every((l) => l.otherName.length > 0)).toBe(true);
  });
});

describe("connecting two people already here", () => {
  test("the admin may: a child link runs from the parent", async () => {
    const { value } = await tryWrite(USER.priya, async (db) => {
      const result = await connectPeople(db, { ownerId: OWNER.lena, relation: "child_of", otherOwnerId: OWNER.frank, parentType: "biological" });
      return { result, edges: await edgesBetween(db, OWNER.lena, OWNER.frank) };
    });
    expect(value?.result).toEqual({ ok: true });
    expect(value?.edges).toEqual([{ from: OWNER.frank, to: OWNER.lena, kind: "parent_of", parentType: "biological", ended: false }]);
  });

  test.each([
    ["somebody to themselves", { ownerId: OWNER.maya, relation: "spouse_of", otherOwnerId: OWNER.maya }, /themselves/i],
    ["a link that already exists", { ownerId: OWNER.maya, relation: "child_of", otherOwnerId: OWNER.rose, parentType: "biological" }, /already/i],
    ["a marriage stored the other way round", { ownerId: OWNER.maya, relation: "spouse_of", otherOwnerId: OWNER.daniel }, /already/i],
    ["somebody as their own ancestor", { ownerId: OWNER.rose, relation: "child_of", otherOwnerId: OWNER.ivy, parentType: "biological" }, /own ancestor/i],
  ] as const)("refuses %s", async (_what, link, problem) => {
    const { value } = await tryWrite(USER.priya, (db) => connectPeople(db, link));
    expect(value).toEqual({ ok: false, problem: expect.stringMatching(problem) });
  });

  test.each([
    ["an ordinary member", USER.maya],
    ["a third party", USER.sam],
  ])("%s may not", async (_who, userId) => {
    const { code } = await tryWrite(userId, (db) => connectPeople(db, { ownerId: OWNER.ivy, relation: "spouse_of", otherOwnerId: OWNER.theo }));
    expect(code).toBe(REFUSED);
  });
});

describe("ending and removing a link", () => {
  test("the admin may end a marriage; it stays, dated", async () => {
    const { value } = await tryWrite(USER.priya, async (db) => {
      const result = await endLink(db, await edgeId(db, OWNER.rose, OWNER.frank, "spouse_of"));
      return { result, edges: await edgesBetween(db, OWNER.rose, OWNER.frank) };
    });
    expect(value?.result).toEqual({ ok: true });
    expect(value?.edges.map((e) => e.ended)).toEqual([true]);
  });

  test("a biological parent is not ended, only removed if it was a mistake", async () => {
    const { value } = await tryWrite(USER.priya, async (db) => endLink(db, await edgeId(db, OWNER.rose, OWNER.maya, "parent_of")));
    expect(value).toEqual({ ok: false, problem: expect.stringMatching(/remove/i) });
  });

  test("the admin may remove a link entered by mistake", async () => {
    const { value } = await tryWrite(USER.priya, async (db) => {
      const result = await removeLink(db, await edgeId(db, OWNER.rose, OWNER.lena, "parent_of"));
      return { result, edges: await edgesBetween(db, OWNER.rose, OWNER.lena) };
    });
    expect(value).toEqual({ result: { ok: true }, edges: [] });
  });

  test.each([
    ["an ordinary member", USER.maya],
    ["a third party", USER.sam],
  ])("%s may neither end nor remove, and the link stays", async (_who, userId) => {
    const id = await asUser(USER.priya, (db) => edgeId(db, OWNER.daniel, OWNER.maya, "spouse_of"));
    const { value } = await tryWrite(userId, async (db) => [await endLink(db, id), await removeLink(db, id)]);
    expect(value?.every((r) => !r.ok)).toBe(true);

    const still = await asUser(USER.priya, (db) => edgesBetween(db, OWNER.daniel, OWNER.maya));
    expect(still).toEqual([{ from: OWNER.daniel, to: OWNER.maya, kind: "spouse_of", parentType: null, ended: false }]);
  });

  test("even the admin may change only the columns an edit needs", async () => {
    // Column grants: an edge can be dated as ended, never turned into a
    // different edge, and a person can never be moved onto another owner.
    const kind = await tryWrite(USER.priya, (db) => db.execute(sql`update relationships set kind = 'spouse_of' where from_owner_id = ${OWNER.rose}`));
    const moved = await tryWrite(USER.priya, (db) => db.execute(sql`update people set owner_id = ${OWNER.bram} where owner_id = ${OWNER.lena}`));
    expect([kind.code, moved.code]).toEqual([REFUSED, REFUSED]);
  });
});
