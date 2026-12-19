import { useState } from "react";
import { Form, Link, useNavigation, useSearchParams } from "react-router";

import type { Route } from "./+types/people";
import { ACTIONS, record } from "../activity.server";
import {
  PARENT_TYPES,
  RELATIONS,
  SEXES,
  type Link as PersonLink,
  type ParentType,
} from "../people";
import { sql } from "drizzle-orm";

import { inviteToSignIn, NotAllowed, signInLinkFor } from "../auth.server";
import { addPerson, listAnchors, listHousehold } from "../people.server";
import { Masthead, Page } from "../masthead";
import { Segmented } from "../segmented";
import { roleLabel } from "../roles";
import { withVault } from "../session.server";
import { DateInput } from "../field-control";
import { longDate } from "../when";

export function meta() {
  return [{ title: "People — SafeHouse" }];
}

/**
 * How this surface enforces access.
 *
 * The roster is `select ... from owners left join people left join users`, with
 * no permission logic in it. All three tables carry row-level security, so a
 * third party sees the one business they were granted and a member sees their
 * own circle — and because `users_read` hands out your own row and the whole
 * table to an admin, somebody else's login comes back as null rather than being
 * filtered out here.
 *
 * `canAdd` below is presentation and nothing else. It decides whether the form
 * is drawn; `0009_person_writes.sql` decides whether the insert is allowed, and
 * a hand-posted form from a member is refused by the database. The one rule in
 * CLAUDE.md is not enforced by this file.
 *
 * Writes go through `withVault`, never `withViewedVault`: an admin looking
 * through somebody else's eyes is in a read-only transaction and could not add
 * a person even if this route tried.
 */
export async function loader({ request }: Route.LoaderArgs) {
  return withVault(request, async (db, user) => {
    const canAdd = user.role === "admin";

    // Only asked for when the form will be drawn. Not a permission measure —
    // `listAnchors` is policy-filtered like everything else — just no reason to
    // send a list nothing renders.
    const [roster, anchors] = await Promise.all([
      listHousehold(db),
      canAdd ? listAnchors(db) : [],
    ]);

    // Whom the form attaches to first: the admin themself, when linked to a person.
    return { roster, anchors, canAdd, me: user.personOwnerId };
  });
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();

  const intent = String(form.get("intent") ?? "");
  if (intent === "invite" || intent === "link") {
    return signInAction(request, intent, form);
  }

  const relation = String(form.get("relation") ?? "");
  const anchorOwnerId = String(form.get("anchorOwnerId") ?? "");
  const parentType = (PARENT_TYPES.find((t) => t.value === form.get("parentType"))?.value ?? "biological") as ParentType;
  // Optional: the child's other parent, and the new parent's partner. Empty is "nobody".
  const optionalId = (name: string) => String(form.get(name) ?? "").trim() || null;

  // "The root of the tree" is a real answer, not a missing one: the first person
  // in a household has nobody to attach to (`PRODUCT.md` §Screens).
  const link: PersonLink | null =
    relation === "root" || !anchorOwnerId
      ? null
      : relation === "spouse_of" || relation === "sibling_of"
        ? { relation, anchorOwnerId }
        : relation === "child_of"
          ? { relation, anchorOwnerId, parentType, otherParentOwnerId: optionalId("otherParentOwnerId") }
          : relation === "parent_of"
            ? { relation, anchorOwnerId, parentType, spouseOfOwnerId: optionalId("spouseOfOwnerId") }
            : null;

  if (relation && relation !== "root" && !link) {
    return { error: "Pick how they are related." };
  }

  const bornOn = String(form.get("bornOn") ?? "").trim();
  const sexField = String(form.get("sex") ?? "");
  // Anything but the two values is "not recorded", rather than an error or a
  // cast failure in the database.
  const sex = SEXES.find((option) => option.value === sexField)?.value ?? null;

  try {
    const added = await withVault(request, async (db) => {
      const result = await addPerson(db, {
        givenName: String(form.get("givenName") ?? ""),
        familyName: String(form.get("familyName") ?? ""),
        bornOn: bornOn || null,
        sex,
        link,
      });

      // In the same transaction as the insert, so a log that cannot be written
      // takes the person with it (activity.server.ts).
      if (result.ok) {
        await record(db, {
          action: ACTIONS.personAdded,
          subjectType: "owner",
          subjectId: result.ownerId,
        });
      }

      return result;
    });

    // The name is the one just typed, said back so the person can see what
    // happened; the id only keys a fresh, empty form for the next one.
    return added.ok
      ? {
          added: true as const,
          addedName: `${String(form.get("givenName") ?? "").trim()} ${String(form.get("familyName") ?? "").trim()}`,
          addedId: added.ownerId,
        }
      : { error: added.problem };
  } catch (error) {
    // A refusal reads as a database error. Saying more than this would describe
    // a rule to somebody the rule exists to stop.
    if ((error as { cause?: { code?: string } })?.cause?.code === "42501") {
      return { error: "Only the household administrator can add a person." };
    }

    throw error;
  }
}

/**
 * Inviting somebody, or making a new sign-in link for them.
 *
 * Who may is decided in auth.server.ts, which checks the session for an active
 * admin before it asks any question at all. The vault transaction here does two
 * other jobs: it confirms the owner is a person this admin can see, through the
 * ordinary policies, and it writes the log line. The link is returned only
 * after that line is written, so a link nobody logged is a link nobody saw.
 */
async function signInAction(request: Request, intent: "invite" | "link", form: FormData) {
  const ownerId = String(form.get("ownerId") ?? "");

  try {
    return await withVault(request, async (db) => {
      const [person] = await db.execute<{ name: string }>(sql`
        select display_name as name from owners
        where id = ${ownerId} and kind = 'person' and archived_at is null
      `);
      if (!person) return { ownerId, error: "Pick somebody in the household." };

      const result =
        intent === "invite"
          ? await inviteToSignIn(request.headers, {
              personOwnerId: ownerId,
              email: String(form.get("email") ?? ""),
              name: person.name,
            })
          : await signInLinkFor(request.headers, ownerId);

      if (!result.ok) return { ownerId, error: result.problem };

      await record(db, {
        action: intent === "invite" ? ACTIONS.accountInvited : ACTIONS.signInLinkMade,
        subjectType: "owner",
        subjectId: ownerId,
      });

      return { ownerId, link: result.link };
    });
  } catch (error) {
    if (error instanceof NotAllowed) {
      return { ownerId, error: "Only the household administrator can do that." };
    }
    throw error;
  }
}

/** The link, once, with what to do with it. */
function SignInControls({
  row,
  result,
}: {
  row: { ownerId: string; displayName: string; hasAccount: boolean };
  result?: { link?: string; error?: string };
}) {
  if (result?.link) {
    return (
      <div className="sheet flex flex-col gap-2 p-3 text-xs">
        <input
          readOnly
          aria-label={`Sign-in link for ${row.displayName}`}
          className="field font-mono text-xs tracking-wide"
          value={result.link}
          onFocus={(event) => event.currentTarget.select()}
        />
        <span className="text-gray-500">
          Give this to {row.displayName} yourself. It works once, for three days,
          and it is not shown again.
        </span>
      </div>
    );
  }

  return (
    <Form method="post" className="flex flex-wrap items-center gap-2 text-sm">
      <input type="hidden" name="ownerId" value={row.ownerId} />
      {row.hasAccount ? (
        <button className="btn btn-secondary btn-sm" type="submit" name="intent" value="link">
          New sign-in link
        </button>
      ) : (
        <>
          <input
            className="field min-h-8 w-auto min-w-0 flex-1 py-1 sm:max-w-64"
            type="email"
            name="email"
            placeholder="their email"
            aria-label={`Email for ${row.displayName}`}
            required
          />
          <button className="btn btn-secondary btn-sm" type="submit" name="intent" value="invite">
            Invite
          </button>
        </>
      )}
      {result?.error ? <span className="text-xs text-red-700 dark:text-red-400">{result.error}</span> : null}
    </Form>
  );
}

const KIND_LABELS: Record<string, string> = {
  person: "People",
  business: "Businesses",
  household: "The household",
};

/**
 * Three tabs for an administrator, in the URL (`?tab=sign-ins`) so a form posts
 * back to the tab it was on: who is in the household, who can sign in, and the
 * form for adding somebody. Everybody else sees the roster alone, with no tabs.
 */
const TABS = [
  { key: "everyone", label: "Everyone" },
  { key: "sign-ins", label: "Sign-ins" },
  { key: "add", label: "Add somebody" },
] as const;
type Tab = (typeof TABS)[number]["key"];

type Row = Route.ComponentProps["loaderData"]["roster"][number];

export default function People({ loaderData, actionData }: Route.ComponentProps) {
  const { roster, canAdd } = loaderData;
  const [params] = useSearchParams();
  const tab: Tab = canAdd ? (TABS.find((t) => t.key === params.get("tab"))?.key ?? "everyone") : "everyone";

  const groups = ["person", "business", "household"].filter((kind) =>
    roster.some((row) => row.kind === kind),
  );

  const serial = groups
    .map((kind) => {
      const n = roster.filter((row) => row.kind === kind).length;
      return kind === "person" ? `${n} ${n === 1 ? "person" : "people"}` : kind === "business" ? `${n} ${n === 1 ? "business" : "businesses"}` : `${n} household`;
    })
    .join(" · ");

  return (
    <>
      <Masthead title="People" serial={serial || undefined} />

      <Page narrow>
        {canAdd ? (
          <Segmented
            label="People"
            options={TABS.map((t) => ({ to: t.key === "everyone" ? "/people" : `/people?tab=${t.key}`, label: t.label, current: t.key === tab }))}
          />
        ) : null}

        {tab === "everyone" ? <Everyone roster={roster} groups={groups} showSignIn={canAdd} /> : null}
        {tab === "sign-ins" ? <SignIns roster={roster} actionData={actionData} /> : null}
        {tab === "add" ? <AddSomebody anchors={loaderData.anchors} me={loaderData.me} actionData={actionData} /> : null}
      </Page>
    </>
  );
}

/** Everyone documents can be filed to, each name opening their papers. */
function Everyone({ roster, groups, showSignIn }: { roster: Row[]; groups: string[]; showSignIn: boolean }) {
  return (
    <>
      <p className="-mb-2 max-w-prose text-base text-gray-700">
        Everyone and everything documents can be filed to. A name opens their papers.
      </p>
      {groups.map((kind) => {
        const members = roster.filter((row) => row.kind === kind);
        return (
          <section key={kind} aria-labelledby={`group-${kind}`} className="sheet flex flex-col">
            <div className="flex items-baseline justify-between gap-4 border-b border-gray-200 px-4 pb-3 pt-4 md:px-5">
              <h2 id={`group-${kind}`} className="text-2xl font-semibold tracking-[-0.02em]">{KIND_LABELS[kind]}</h2>
              <span className="font-mono text-xs text-gray-500">{members.length}</span>
            </div>
            <ul className="text-sm">
              {members.map((row) => (
                <li
                  key={row.ownerId}
                  className="relative flex items-center gap-4 border-b border-gray-200 px-4 py-3 last:border-b-0 hover:bg-gray-50 md:px-5"
                >
                  <span className="min-w-0 flex-1">
                    <Link to={`/vault?owner=${row.ownerId}`} className="row-link font-semibold no-underline">
                      {row.displayName}
                    </Link>
                    {row.diedOn ? (
                      <span className="text-gray-500"> · died <span className="font-mono text-xs">{longDate(row.diedOn)}</span></span>
                    ) : null}
                    {row.archived ? <span className="text-gray-500"> · archived</span> : null}
                  </span>
                  {/* Only an administrator reads every account; anybody else
                      would see "no sign-in" for a relative who has one. */}
                  {showSignIn && kind === "person" ? (
                    <span className="hidden text-xs text-gray-500 sm:inline">
                      {row.account ? `${roleLabel(row.account.role)}${row.account.disabled ? ", disabled" : ""}` : "no sign-in"}
                    </span>
                  ) : null}
                  <span className="w-20 shrink-0 text-right text-xs text-gray-500">
                    <span className="font-mono">{row.recordCount}</span> {row.recordCount === 1 ? "record" : "records"}
                  </span>
                  {/* Above the row link's stretched hit area, so it is its own click. */}
                  {showSignIn && kind === "person" ? (
                    <Link to={`/people/${row.ownerId}`} className="btn btn-secondary btn-sm relative z-10">
                      Edit
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** Who can sign in, and the one thing to do for each: invite them, or make them a new link. */
function SignIns({ roster, actionData }: { roster: Row[]; actionData: Route.ComponentProps["actionData"] }) {
  const people = roster.filter((row) => row.kind === "person");
  const can = people.filter((row) => !row.archived && !row.diedOn);
  const withAccount = can.filter((row) => row.account);
  const without = can.filter((row) => !row.account);
  const resultFor = (row: Row) =>
    actionData && "ownerId" in actionData && actionData.ownerId === row.ownerId ? actionData : undefined;

  const list = (rows: Row[], id: string, title: string, hint: string) => (
    <section aria-labelledby={id} className="sheet flex flex-col">
      <div className="flex flex-col gap-1 border-b border-gray-200 px-4 pb-3 pt-4 md:px-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id={id} className="text-2xl font-semibold tracking-[-0.02em]">{title}</h2>
          <span className="font-mono text-xs text-gray-500">{rows.length}</span>
        </div>
        <p className="text-xs text-gray-500 max-w-prose">{hint}</p>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-gray-500 md:px-5">Nobody.</p>
      ) : (
        <ul className="text-sm">
          {rows.map((row) => (
            <li key={row.ownerId} className="flex flex-col gap-2 border-b border-gray-200 px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between md:px-5">
              <span className="min-w-0">
                <span className="font-semibold">{row.displayName}</span>
                {row.account ? (
                  <span className="block text-xs text-gray-500">
                    {roleLabel(row.account.role)}
                    {row.account.disabled ? ", disabled" : ""}
                  </span>
                ) : null}
              </span>
              <SignInControls row={{ ...row, hasAccount: row.account !== null }} result={resultFor(row)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <>
      <p className="-mb-2 max-w-prose text-base text-gray-700">
        A person and a sign-in are different things. Papers are filed to a person whether or not they ever sign in;
        what a sign-in can see is set in <Link to="/access" className="underline">Access</Link>.
      </p>
      {list(withAccount, "can-sign-in", "Can sign in", "A new link replaces their password the moment they use it. Use it when somebody is locked out.")}
      {list(without, "no-sign-in", "No sign-in yet", "An invite makes them a household member, who sees their own family from the tree. The link it gives you is shown once.")}
    </>
  );
}


type Anchor = Route.ComponentProps["loaderData"]["anchors"][number];

/**
 * Two steps, in the order they are spoken: who they are, then where they fit
 * — "___ is the ___ of ___". The second half asks only what the relation
 * needs, and says back in one sentence what will be written, so a wrong pick
 * is caught before it is a wrong edge.
 */
function AddSomebody({
  anchors,
  me,
  actionData,
}: {
  anchors: Anchor[];
  me: string | null;
  actionData: Route.ComponentProps["actionData"];
}) {
  const added = actionData && "added" in actionData ? actionData : null;

  return (
    <section aria-labelledby="add-somebody" className="sheet flex flex-col gap-5 p-5 md:p-6">
      {added ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--accent)] bg-[var(--accent-tint)] p-4">
          <p className="text-sm">
            <strong className="font-semibold">{added.addedName}</strong> is in the household.
          </p>
          <span className="flex gap-4 text-sm">
            <Link to={`/people/${added.addedId}`} className="underline">Edit them</Link>
            <Link to="/tree" className="underline">See the family tree</Link>
          </span>
        </div>
      ) : null}

      <h2 id="add-somebody" className="text-2xl font-semibold tracking-[-0.02em]">
        {added ? "Add another member" : "Add somebody"}
      </h2>

      {/* Keyed by who was just added, so a success gives a fresh, empty form. */}
      <AddForm key={added?.addedId ?? "first"} anchors={anchors} me={me} focus={Boolean(added)} actionData={actionData} />
    </section>
  );
}

function AddForm({
  anchors,
  me,
  focus,
  actionData,
}: {
  anchors: Anchor[];
  me: string | null;
  focus: boolean;
  actionData: Route.ComponentProps["actionData"];
}) {
  const navigation = useNavigation();
  const saving = navigation.state === "submitting";
  const first = anchors.length === 0;

  const [givenName, setGivenName] = useState("");
  const [relation, setRelation] = useState<string>(first ? "root" : "child_of");
  const [anchorId, setAnchorId] = useState(anchors.find((a) => a.ownerId === me)?.ownerId ?? anchors[0]?.ownerId ?? "");
  const anchor = anchors.find((a) => a.ownerId === anchorId);
  const nameOf = (id: string) => anchors.find((a) => a.ownerId === id)?.displayName ?? "";

  // Defaults that follow the anchor: their one spouse as the other parent,
  // their one parent as the new parent's partner.
  const defaultOther = anchor?.spouseIds.length === 1 ? anchor.spouseIds[0] : "";
  const [otherParent, setOtherParent] = useState<string | null>(null);
  const other = otherParent ?? defaultOther;
  const loneParent = anchor?.parentIds.length === 1 ? anchor.parentIds[0] : null;
  const [marriedToLone, setMarriedToLone] = useState(true);

  const pick = (id: string) => {
    setAnchorId(id);
    setOtherParent(null);
    setMarriedToLone(true);
  };

  const who = givenName.trim() || "They";
  const anchorName = anchor?.displayName ?? "";
  const summary =
    relation === "root"
      ? `${who} will be the first person on the tree.`
      : relation === "child_of"
        ? `${who} will be the child of ${anchorName}${other ? ` and ${nameOf(other)}` : ""}.`
        : relation === "parent_of"
          ? `${who} will be a parent of ${anchorName}${loneParent && marriedToLone ? `, married to ${nameOf(loneParent)}` : ""}.`
          : relation === "spouse_of"
            ? `${who} will be married to ${anchorName}.`
            : anchor && anchor.parentIds.length > 0
              ? `${who} will share ${anchorName}'s parents: ${anchor.parentIds.map(nameOf).join(" and ")}.`
              : null;
  const blocked = relation === "sibling_of" && (anchor?.parentIds.length ?? 0) === 0;

  return (
    <Form method="post" className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-semibold text-gray-500">1 · Who they are</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Given name
            {/* Focused only after a success, to start the next one. */}
            <input className="field font-normal" name="givenName" autoComplete="off" required autoFocus={focus} value={givenName} onChange={(e) => setGivenName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Family name
            <input className="field font-normal" name="familyName" autoComplete="off" required />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Born <span className="sr-only">(optional)</span>
            <DateInput name="bornOn" value="" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Sex
            <select className="field font-normal" name="sex" defaultValue="">
              <option value="">not recorded</option>
              {SEXES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4 border-t border-gray-200 pt-5">
        <legend className="sr-only">Where they fit</legend>
        <p className="text-sm font-semibold text-gray-500">2 · Where they fit</p>
        {first ? (
          <>
            <input type="hidden" name="relation" value="root" />
            <p className="max-w-prose rounded-md border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">
              There is nobody here yet, so this person is the root of the tree and attaches to nobody.
            </p>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-3 text-base">
              <span>{givenName.trim() ? <strong className="font-semibold">{givenName.trim()}</strong> : "They"} {givenName.trim() ? "is" : "are"} the</span>
              <select className="field w-auto" name="relation" aria-label="How they are related" value={relation} onChange={(e) => setRelation(e.target.value)}>
                {RELATIONS.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
              <select className="field w-auto font-semibold" name="anchorOwnerId" aria-label="To whom" required value={anchorId} onChange={(e) => pick(e.target.value)}>
                {anchors.map((a) => (
                  <option key={a.ownerId} value={a.ownerId}>{a.displayName}{a.ownerId === me ? " (you)" : ""}</option>
                ))}
              </select>
            </div>

            {relation === "child_of" ? (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                And of
                <select className="field w-auto max-w-80 font-normal" name="otherParentOwnerId" value={other} onChange={(e) => setOtherParent(e.target.value)}>
                  <option value="">nobody else on the tree</option>
                  {anchor?.spouseIds.length ? (
                    <optgroup label={`${anchorName}'s spouse`}>
                      {anchor.spouseIds.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
                    </optgroup>
                  ) : null}
                  <optgroup label="Somebody else">
                    {anchors
                      .filter((a) => a.ownerId !== anchorId && !anchor?.spouseIds.includes(a.ownerId))
                      .map((a) => <option key={a.ownerId} value={a.ownerId}>{a.displayName}</option>)}
                  </optgroup>
                </select>
              </label>
            ) : null}

            {relation === "child_of" || relation === "parent_of" ? (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                What kind of {relation === "child_of" ? "child" : "parent"}
                <select className="field w-auto max-w-56 font-normal" name="parentType" defaultValue="biological">
                  {PARENT_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>{type.label}</option>
                  ))}
                </select>
                <span className="text-xs font-normal text-gray-500">
                  A step-parent sees nothing through the tree; a guardian does while the guardianship lasts.
                </span>
              </label>
            ) : null}

            {relation === "parent_of" && loneParent ? (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="spouseOfOwnerId" value={loneParent} checked={marriedToLone} onChange={(e) => setMarriedToLone(e.target.checked)} />
                Married to {nameOf(loneParent)}, {anchorName}&apos;s other parent
              </label>
            ) : null}

            {blocked ? (
              <p role="alert" className="max-w-prose text-sm text-red-700 dark:text-red-400">
                {anchorName} has no parents on the tree yet, and brothers and sisters are worked out from a shared parent.
                Add a parent first, or link one from {anchorName}&apos;s page.
              </p>
            ) : null}
          </>
        )}

        {summary && !blocked ? (
          <p className="rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">{summary}</p>
        ) : null}
      </fieldset>

      {actionData && !("ownerId" in actionData) && "error" in actionData && actionData.error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">{actionData.error}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 pt-4">
        <button className="btn btn-primary" type="submit" disabled={saving || blocked}>
          {saving ? "Adding…" : "Add to the household"}
        </button>
        <p className="text-xs text-gray-500 max-w-prose">
          This does not give them a sign-in. That is a separate step, under Sign-ins.
        </p>
      </div>
    </Form>
  );
}
