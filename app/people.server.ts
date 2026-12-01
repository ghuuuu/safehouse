/**
 * The household roster, and adding somebody to it.
 *
 * One sentence drives the whole thing: *"___ is the ___ of ___."* Name the
 * person, pick the relationship, pick who they attach to (`PRODUCT.md`
 * §Screens). The first person in a household has nobody to attach to, so the
 * link is allowed to be absent rather than faked.
 *
 * **A person is not a login.** Creating one of these rows grants nobody
 * anything; it says somebody exists and how they are related. Attaching an
 * account happens elsewhere, on the other connection (D24), and that is the act
 * with the escalation risk in it.
 *
 * What is not here is any permission logic. The roster reads `owners`, `people`
 * and `users` through the ordinary policies, so a viewer sees the owners they
 * are entitled to and — because `users_read` hands out your own row and the
 * admin's view — somebody else's login shows as absent without a line of
 * filtering (CLAUDE.md). Adding a person is refused by
 * `0009_person_writes.sql`, not by a role check written here.
 *
 * Nothing in this module logs. A person's name and date of birth are record
 * field values by any reasonable reading of CLAUDE.md.
 */

import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";

import type { VaultTransaction } from "./db.server";
import { canEnd, type Connection, type Link, type ParentType, type PersonLinkRow, type Sex } from "./people";

export type NewPerson = {
  givenName: string;
  familyName: string;
  bornOn: string | null;
  /** Absent or null when the form left it blank. */
  sex?: Sex | null;
  /** Null for the first person in a household, who has nobody to attach to. */
  link: Link | null;
};

export type Added =
  | { ok: true; ownerId: string }
  /** Something the person filling in the form can fix, said in their words. */
  | { ok: false; problem: string };

export type RosterEntry = {
  ownerId: string;
  kind: "person" | "business" | "household";
  displayName: string;
  /**
   * Said because the roster says it. Given name, family name and date of birth
   * are deliberately absent: nothing renders them, and a payload that carries
   * what the page does not draw is the habit that puts a passport number in a
   * response one refactor later (CLAUDE.md).
   */
  diedOn: string | null;
  archived: boolean;
  recordCount: number;
  /** Null when there is no login, or when this viewer may not see it. */
  account: { name: string; role: string; disabled: boolean } | null;
};

export async function listHousehold(
  db: VaultTransaction,
): Promise<RosterEntry[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select
      o.id as "ownerId",
      o.kind,
      o.display_name as "displayName",
      o.archived_at is not null as archived,
      to_char(p.died_on, 'YYYY-MM-DD') as "diedOn",
      (select count(*) from records r where r.owner_id = o.id)::int
        as "recordCount",
      -- Read through users_read, which gives out your own row and the whole
      -- table to an admin. So a member looking at their family sees one login,
      -- their own, and the rest come back null — the filtering is the policy's,
      -- not this query's. At most one account can be here: a partial unique
      -- index in 0009 makes a second one impossible, which is what lets this be
      -- a join rather than a correlated lookup.
      u.name as "accountName",
      u.role as "accountRole",
      u.disabled_at is not null as "accountDisabled"
    from owners o
    left join people p on p.owner_id = o.id
    left join users u on u.person_owner_id = o.id
    order by o.kind, o.display_name
  `);

  return [...rows].map((row) => ({
    ownerId: row.ownerId as string,
    kind: row.kind as RosterEntry["kind"],
    displayName: row.displayName as string,
    diedOn: (row.diedOn as string | null) ?? null,
    archived: row.archived as boolean,
    recordCount: row.recordCount as number,
    account: row.accountName
      ? {
          name: row.accountName as string,
          role: row.accountRole as string,
          disabled: row.accountDisabled as boolean,
        }
      : null,
  }));
}

/**
 * Owners the new person could attach to: the people already in the tree.
 *
 * Only what the asker can see, for the same reason as everything else. In
 * practice only an admin reaches the form at all, and an admin sees everybody.
 */
export type Anchor = {
  ownerId: string;
  displayName: string;
  /** Current spouses: offered first as a new child's other parent. */
  spouseIds: string[];
  /** Current parents: a sibling gets these, and a new parent may marry one. */
  parentIds: string[];
};

export async function listAnchors(db: VaultTransaction): Promise<Anchor[]> {
  const rows = await db.execute<Anchor>(sql`
    select
      o.id as "ownerId",
      o.display_name as "displayName",
      array(
        select case when r.from_owner_id = o.id then r.to_owner_id else r.from_owner_id end
        from relationships r
        where r.kind = 'spouse_of' and r.ended_on is null
          and o.id in (r.from_owner_id, r.to_owner_id)
        order by 1
      )::text[] as "spouseIds",
      array(
        select r.from_owner_id from relationships r
        where r.to_owner_id = o.id and r.kind = 'parent_of' and r.ended_on is null
        order by 1
      )::text[] as "parentIds"
    from owners o
    join people p on p.owner_id = o.id
    where o.archived_at is null
    order by o.display_name
  `);

  return [...rows];
}

export type Done = { ok: true } | { ok: false; problem: string };

export type PersonDetails = {
  ownerId: string;
  displayName: string;
  givenName: string;
  familyName: string;
  bornOn: string | null;
  diedOn: string | null;
  sex: Sex | null;
  links: PersonLinkRow[];
};

/**
 * One person and their links, for the edit page. Through the ordinary
 * policies, so somebody this viewer cannot see comes back null.
 */
export async function getPerson(db: VaultTransaction, ownerId: string): Promise<PersonDetails | null> {
  const [person] = await db.execute<Omit<PersonDetails, "links">>(sql`
    select o.id as "ownerId", o.display_name as "displayName",
      p.given_name as "givenName", p.family_name as "familyName",
      to_char(p.born_on, 'YYYY-MM-DD') as "bornOn", to_char(p.died_on, 'YYYY-MM-DD') as "diedOn", p.sex
    from owners o join people p on p.owner_id = o.id
    where o.id = ${ownerId}
  `);
  if (!person) return null;

  const links = await db.execute<PersonLinkRow>(sql`
    select r.id,
      case when r.kind = 'spouse_of' then 'spouse' when r.to_owner_id = ${ownerId} then 'parent' else 'child' end as role,
      other.id as "otherOwnerId", other.display_name as "otherName",
      r.parent_type as "parentType", r.ended_on is not null as ended, to_char(r.ended_on, 'YYYY-MM-DD') as "endedOn"
    from relationships r
    join owners other on other.id = case when r.from_owner_id = ${ownerId} then r.to_owner_id else r.from_owner_id end
    where ${ownerId} in (r.from_owner_id, r.to_owner_id)
    order by r.ended_on nulls first, 2, other.display_name
  `);

  return { ...person, links: [...links] };
}

/**
 * Correct a person's details. The name the vault shows (`owners.display_name`)
 * follows the two name fields, so the roster, the tree and every drawer agree.
 */
export async function updatePerson(
  db: VaultTransaction,
  ownerId: string,
  changes: { givenName: string; familyName: string; bornOn: string | null; diedOn: string | null; sex: Sex | null },
): Promise<Done> {
  const givenName = changes.givenName.trim();
  const familyName = changes.familyName.trim();
  if (!givenName || !familyName) return { ok: false, problem: "A given name and a family name, please." };
  if (changes.bornOn && changes.diedOn && changes.diedOn < changes.bornOn) {
    return { ok: false, problem: "The date they died is before the date they were born." };
  }

  // An update the policy does not allow matches no row rather than failing, so
  // the count is the answer: none means this person is not the asker's to edit.
  const updated = await db.execute(sql`
    update people set
      given_name = ${givenName}, family_name = ${familyName},
      born_on = ${changes.bornOn ? sql`${changes.bornOn}::date` : sql`null`},
      died_on = ${changes.diedOn ? sql`${changes.diedOn}::date` : sql`null`},
      sex = ${changes.sex ? sql`${changes.sex}::person_sex` : sql`null`}
    where owner_id = ${ownerId}
    returning owner_id
  `);
  if (updated.length === 0) return { ok: false, problem: "Only the household administrator can change a person." };

  await db.execute(sql`update owners set display_name = ${`${givenName} ${familyName}`} where id = ${ownerId}`);
  return { ok: true };
}

/**
 * A link between two people already in the tree, said from the first one's
 * side: "Ira is the parent of Callie". Refused, in words, when it names one
 * person twice, already exists, or would make somebody their own ancestor;
 * refused by the database (0009) for anybody but the administrator.
 */
export async function connectPeople(db: VaultTransaction, link: Connection): Promise<Done> {
  if (link.ownerId === link.otherOwnerId) return { ok: false, problem: "Nobody can be linked to themselves." };

  const [from, to] = link.relation === "child_of" ? [link.otherOwnerId, link.ownerId] : [link.ownerId, link.otherOwnerId];
  const kind = link.relation === "spouse_of" ? "spouse_of" : "parent_of";

  const [existing] = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from relationships
    where ended_on is null and kind = ${kind}
      and ((from_owner_id = ${from} and to_owner_id = ${to})
        or (${kind} = 'spouse_of' and from_owner_id = ${to} and to_owner_id = ${from}))
  `);
  if (existing.n > 0) return { ok: false, problem: "They are already linked that way." };

  if (kind === "parent_of") {
    // Would the child already be above the parent? Walk up from the parent.
    const [loop] = await db.execute<{ n: number }>(sql`
      with recursive above(id) as (
        select ${from}::uuid
        union
        select r.from_owner_id from relationships r join above a on r.to_owner_id = a.id where r.kind = 'parent_of'
      )
      select count(*)::int as n from above where id = ${to}
    `);
    if (loop.n > 0) return { ok: false, problem: "That would make somebody their own ancestor." };
  }

  await db.execute(sql`
    insert into relationships (from_owner_id, to_owner_id, kind, parent_type)
    values (${from}, ${to}, ${kind}, ${kind === "parent_of" ? sql`${link.parentType}::parent_type` : sql`null`})
  `);
  return { ok: true };
}

/** Date a marriage, guardianship or step-parent's link as ended today. It stays on the tree, dotted (D16). */
export async function endLink(db: VaultTransaction, linkId: string): Promise<Done> {
  const [edge] = await db.execute<{ kind: string; parentType: ParentType | null; ended: boolean }>(sql`
    select kind, parent_type as "parentType", ended_on is not null as ended from relationships where id = ${linkId}
  `);
  if (!edge) return { ok: false, problem: "That link is not there." };
  if (!canEnd({ role: edge.kind === "spouse_of" ? "spouse" : "parent", parentType: edge.parentType, ended: edge.ended })) {
    return { ok: false, problem: "A parent by birth or adoption is never ended. If it was a mistake, remove it." };
  }

  const ended = await db.execute(sql`
    update relationships set ended_on = current_date where id = ${linkId} and ended_on is null returning id
  `);
  return ended.length > 0 ? { ok: true } : { ok: false, problem: "Only the household administrator can end a link." };
}

/** Take away a link entered by mistake. Removing an edge only ever narrows who sees what. */
export async function removeLink(db: VaultTransaction, linkId: string): Promise<Done> {
  const removed = await db.execute(sql`delete from relationships where id = ${linkId} returning id`);
  return removed.length > 0 ? { ok: true } : { ok: false, problem: "Only the household administrator can remove a link." };
}

/**
 * Write a person, and the one edge that says where they belong.
 *
 * Three statements in the caller's transaction, which is the whole transaction
 * for the request: if the relationship is refused, the owner and the person go
 * with it. A half-added person — in the roster, attached to nobody, with no way
 * to tell whether that was meant — is worse than a failed form.
 */
export async function addPerson(
  db: VaultTransaction,
  person: NewPerson,
): Promise<Added> {
  const givenName = person.givenName.trim();
  const familyName = person.familyName.trim();

  if (!givenName || !familyName) {
    return { ok: false, problem: "A given name and a family name, please." };
  }

  // Resolved before anything is written, because the answer can be "no" and a
  // refusal is cheaper than a rollback.
  const parents =
    person.link?.relation === "sibling_of"
      ? await activeParentsOf(db, person.link.anchorOwnerId)
      : [];

  const link = person.link;
  if (link?.relation === "child_of" && link.otherParentOwnerId === link.anchorOwnerId) {
    return { ok: false, problem: "The other parent has to be somebody else." };
  }
  if (link?.relation === "parent_of" && link.spouseOfOwnerId === link.anchorOwnerId) {
    return { ok: false, problem: "A parent cannot be married to their own child." };
  }

  if (person.link?.relation === "sibling_of" && parents.length === 0) {
    return {
      ok: false,
      problem:
        "Siblings are worked out from a shared parent rather than stored, so this needs a parent on file first. Add the parent, then come back.",
    };
  }

  // The id is made here rather than asked for back, and not only to match
  // `fileDocument`. `returning id` is read through `owners_read`, whose
  // predicate is a STABLE function over the permission views — and a stable
  // function is evaluated against the snapshot the statement began with, which
  // does not contain the row being inserted. The insert succeeds, the read of
  // its own output does not, and Postgres reports it as a row-level security
  // violation on the insert. Measured, not guessed: that is what sent the first
  // run of people.test.ts red.
  const ownerId = randomUUID();

  await db.execute(sql`
    insert into owners (id, kind, display_name)
    values (${ownerId}, 'person', ${`${givenName} ${familyName}`})
  `);

  await db.execute(sql`
    insert into people (owner_id, given_name, family_name, born_on, sex)
    values (
      ${ownerId}, ${givenName}, ${familyName},
      ${person.bornOn ? sql`${person.bornOn}::date` : sql`null`},
      ${person.sex ? sql`${person.sex}::person_sex` : sql`null`}
    )
  `);

  for (const edge of edgesFor(ownerId, person.link, parents)) {
    await db.execute(sql`
      insert into relationships
        (from_owner_id, to_owner_id, kind, parent_type, started_on)
      values (
        ${edge.from}, ${edge.to}, ${edge.kind}, ${edge.parentType},
        ${person.bornOn && edge.kind === "parent_of" ? sql`${person.bornOn}::date` : sql`null`}
      )
    `);
  }

  return { ok: true, ownerId };
}

type Edge = {
  from: string;
  to: string;
  kind: "parent_of" | "spouse_of";
  parentType: ParentType | null;
};

/**
 * The sentence, turned into rows.
 *
 * `parent_of` runs from the parent to the child, so which end the new person
 * goes on is the entire difference between a mother and her daughter — and
 * `family_circle` reads it without asking twice. The test pins the direction
 * rather than trusting this comment.
 *
 * A sibling produces no edge of its own. D16 derives siblings from a shared
 * parent and never stores one, so the only honest way to make two people
 * siblings is to give them the same parents.
 */
function edgesFor(
  ownerId: string,
  link: Link | null,
  anchorParents: { ownerId: string; parentType: ParentType }[],
): Edge[] {
  if (!link) return [];

  switch (link.relation) {
    case "child_of":
      // The other parent, when given, gets the same kind: one sentence, one kind.
      return [link.anchorOwnerId, link.otherParentOwnerId].filter((p): p is string => Boolean(p)).map((parent) => ({
        from: parent,
        to: ownerId,
        kind: "parent_of" as const,
        parentType: link.parentType,
      }));
    case "parent_of":
      return [
        {
          from: ownerId,
          to: link.anchorOwnerId,
          kind: "parent_of",
          parentType: link.parentType,
        },
        ...(link.spouseOfOwnerId
          ? [{ from: ownerId, to: link.spouseOfOwnerId, kind: "spouse_of" as const, parentType: null }]
          : []),
      ];
    case "spouse_of":
      // Stored once, in one direction, and the views read it both ways (D16).
      return [
        {
          from: ownerId,
          to: link.anchorOwnerId,
          kind: "spouse_of",
          parentType: null,
        },
      ];
    case "sibling_of":
      return anchorParents.map((parent) => ({
        from: parent.ownerId,
        to: ownerId,
        kind: "parent_of" as const,
        // The anchor's own kind of parenthood is copied: a step-parent of one
        // sibling is a step-parent of the other, and guessing "biological"
        // would quietly assert a thing nobody said.
        parentType: parent.parentType,
      }));
  }
}

/**
 * Who parents the anchor today. Ended edges are excluded on purpose: the
 * fixture's guardianship that ran out is exactly the case where copying an old
 * arrangement onto a new person would be wrong.
 */
async function activeParentsOf(
  db: VaultTransaction,
  anchorOwnerId: string,
): Promise<{ ownerId: string; parentType: ParentType }[]> {
  const rows = await db.execute<{ ownerId: string; parentType: ParentType }>(sql`
    select from_owner_id as "ownerId", parent_type as "parentType"
    from relationships
    where to_owner_id = ${anchorOwnerId}
      and kind = 'parent_of'
      and ended_on is null
    order by from_owner_id
  `);

  return [...rows];
}
