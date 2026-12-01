import { useState } from "react";
import { Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/people.$ownerId";
import { ACTIONS, record } from "../activity.server";
import { Masthead, Page } from "../masthead";
import { canEnd, CONNECTIONS, linkLabel, PARENT_TYPES, SEXES, type Connection, type ParentType } from "../people";
import { connectPeople, endLink, getPerson, listAnchors, removeLink, updatePerson, type Done } from "../people.server";
import { withVault } from "../session.server";
import { longDate } from "../when";

export function meta({ data }: Route.MetaArgs) {
  return [{ title: `${data?.person.displayName ?? "Somebody"} — SafeHouse` }];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How this surface enforces access.
 *
 * Everything is read and written through `withVault`, as the signed-in user,
 * under the ordinary policies. The role check below only decides whether the
 * page is drawn: `0021_person_edits.sql` and `0009_person_writes.sql` refuse
 * an edit, a link, an ending or a removal from anybody but the administrator,
 * and app/db/people-edit.test.ts pins that. A person this viewer cannot see
 * comes back null from `getPerson` and is a 404, the same as one that does not
 * exist. Nothing here logs a name or a date: the activity line carries ids.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  const ownerId = params.ownerId;
  return withVault(request, async (db, user) => {
    if (user.role !== "admin") throw redirect(`/vault?owner=${encodeURIComponent(ownerId)}`);
    const person = UUID.test(ownerId) ? await getPerson(db, ownerId) : null;
    if (!person) throw new Response("Nobody by that name.", { status: 404 });

    const others = (await listAnchors(db))
      .filter((a) => a.ownerId !== ownerId)
      .map(({ ownerId: id, displayName }) => ({ ownerId: id, displayName }));
    return { person, others };
  });
}

export async function action({ request, params }: Route.ActionArgs) {
  const ownerId = params.ownerId;
  if (!UUID.test(ownerId)) throw new Response("Nobody by that name.", { status: 404 });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const text = (name: string) => String(form.get(name) ?? "").trim();

  try {
    return await withVault(request, async (db): Promise<{ intent: string } & Done> => {
      let result: Done;
      let targetId: string | null = null;

      if (intent === "save") {
        const sex = SEXES.find((option) => option.value === text("sex"))?.value ?? null;
        result = await updatePerson(db, ownerId, {
          givenName: text("givenName"),
          familyName: text("familyName"),
          bornOn: text("bornOn") || null,
          diedOn: text("diedOn") || null,
          sex,
        });
      } else if (intent === "connect") {
        const relation = text("relation");
        const otherOwnerId = text("otherOwnerId");
        const parentType = (PARENT_TYPES.find((t) => t.value === text("parentType"))?.value ?? "biological") as ParentType;
        if (!UUID.test(otherOwnerId) || !CONNECTIONS.some((c) => c.value === relation)) {
          return { intent, ok: false, problem: "Pick how they are linked, and to whom." };
        }
        const link: Connection =
          relation === "spouse_of"
            ? { ownerId, relation, otherOwnerId }
            : { ownerId, relation: relation as "child_of" | "parent_of", otherOwnerId, parentType };
        result = await connectPeople(db, link);
        targetId = otherOwnerId;
      } else if (intent === "end" || intent === "remove") {
        const linkId = text("linkId");
        if (!UUID.test(linkId)) return { intent, ok: false, problem: "That link is not there." };
        targetId = text("otherOwnerId") || null;
        result = intent === "end" ? await endLink(db, linkId) : await removeLink(db, linkId);
      } else {
        return { intent, ok: false, problem: "Nothing to do." };
      }

      // In the same transaction as the change, so an unlogged change is no change.
      if (result.ok) {
        const action = { save: ACTIONS.personEdited, connect: ACTIONS.linkAdded, end: ACTIONS.linkEnded, remove: ACTIONS.linkRemoved }[intent]!;
        await record(db, { action, subjectType: "owner", subjectId: ownerId, targetId: targetId && UUID.test(targetId) ? targetId : null });
      }
      return { intent, ...result };
    });
  } catch (error) {
    // A refusal reads as a database error; saying more would describe the rule.
    if ((error as { cause?: { code?: string } })?.cause?.code === "42501") {
      return { intent, ok: false as const, problem: "Only the household administrator can change the family tree." };
    }
    throw error;
  }
}

export default function EditPerson({ loaderData, actionData }: Route.ComponentProps) {
  const { person, others } = loaderData;
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const said = (intent: string) => (actionData?.intent === intent ? actionData : null);
  const saved = said("save");
  const connected = said("connect");
  const changed = said("end") ?? said("remove");

  return (
    <>
      <Masthead title={person.displayName} serial={<Link to="/people" className="underline">People</Link>} />
      <Page narrow>
        <section aria-labelledby="details" className="sheet flex flex-col gap-5 p-5 md:p-6">
          <h2 id="details" className="text-2xl font-semibold tracking-[-0.02em]">Details</h2>
          <Form method="post" className="flex flex-col gap-5">
            <input type="hidden" name="intent" value="save" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Given name
                <input className="field font-normal" name="givenName" defaultValue={person.givenName} autoComplete="off" required />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Family name
                <input className="field font-normal" name="familyName" defaultValue={person.familyName} autoComplete="off" required />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Born
                <input className="field font-mono font-normal" type="date" name="bornOn" defaultValue={person.bornOn ?? ""} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Sex
                <select className="field font-normal" name="sex" defaultValue={person.sex ?? ""}>
                  <option value="">not recorded</option>
                  {SEXES.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Died
                <input className="field font-mono font-normal" type="date" name="diedOn" defaultValue={person.diedOn ?? ""} />
                <span className="text-xs font-normal text-gray-500">Leave empty while they are living.</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button className="btn btn-primary" type="submit" disabled={busy}>Save details</button>
              <Said result={saved} done="Saved." />
            </div>
          </Form>
        </section>

        <section aria-labelledby="links" className="sheet flex flex-col">
          <div className="flex flex-col gap-1 border-b border-gray-200 px-4 pb-3 pt-4 md:px-5">
            <h2 id="links" className="text-2xl font-semibold tracking-[-0.02em]">Family links</h2>
            <p className="max-w-prose text-xs text-gray-500">
              Who {person.givenName} is linked to on the tree. End a marriage, guardianship or step-parent&apos;s link
              that has finished; it stays on the tree, dashed, and gives nobody access. Remove a link only if it was
              entered by mistake.
            </p>
            <Said result={changed} done="Done." />
          </div>
          {person.links.length === 0 ? (
            <p className="px-4 py-3 text-sm text-gray-500 md:px-5">Not linked to anybody yet.</p>
          ) : (
            <ul className="text-sm">
              {person.links.map((link) => (
                <li key={link.id} className="flex flex-col gap-2 border-b border-gray-200 px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between md:px-5">
                  <span className="min-w-0">
                    <span className="text-gray-500">{linkLabel(link)} · </span>
                    <Link to={`/people/${link.otherOwnerId}`} className="font-semibold">{link.otherName}</Link>
                    {link.endedOn ? <span className="text-gray-500"> · ended <span className="font-mono text-xs">{longDate(link.endedOn)}</span></span> : null}
                  </span>
                  <Form method="post" className="flex gap-2">
                    <input type="hidden" name="linkId" value={link.id} />
                    <input type="hidden" name="otherOwnerId" value={link.otherOwnerId} />
                    {canEnd(link) ? (
                      <button className="btn btn-secondary btn-sm" type="submit" name="intent" value="end" disabled={busy}>End</button>
                    ) : null}
                    <button
                      className="btn btn-secondary btn-sm"
                      type="submit"
                      name="intent"
                      value="remove"
                      disabled={busy}
                      onClick={(event) => {
                        if (!window.confirm(`Remove the link between ${person.displayName} and ${link.otherName}? Only do this if it was a mistake.`)) event.preventDefault();
                      }}
                    >
                      Remove
                    </button>
                  </Form>
                </li>
              ))}
            </ul>
          )}
        </section>

        {others.length > 0 ? <Connect key={connected?.ok ? person.links.length : "form"} person={person} others={others} result={connected} busy={busy} /> : null}
      </Page>
    </>
  );
}

/** "Ira is the parent of Callie": a link between two people already here. */
function Connect({
  person,
  others,
  result,
  busy,
}: {
  person: Route.ComponentProps["loaderData"]["person"];
  others: { ownerId: string; displayName: string }[];
  result: ({ intent: string } & Done) | null;
  busy: boolean;
}) {
  // "Callie is the child of Ira": the missing link is most often a parent.
  const [relation, setRelation] = useState<string>("child_of");
  return (
    <section aria-labelledby="connect" className="sheet flex flex-col gap-4 p-5 md:p-6">
      <h2 id="connect" className="text-2xl font-semibold tracking-[-0.02em]">Link to somebody already here</h2>
      <Form method="post" className="flex flex-col gap-4">
        <input type="hidden" name="intent" value="connect" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3 text-base">
          <span className="font-semibold">{person.givenName}</span>
          <span>is the</span>
          <select className="field w-auto" name="relation" aria-label="How they are linked" value={relation} onChange={(e) => setRelation(e.target.value)}>
            {CONNECTIONS.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
          <select className="field w-auto font-semibold" name="otherOwnerId" aria-label="To whom" required defaultValue="">
            <option value="" disabled>pick somebody</option>
            {others.map((o) => (
              <option key={o.ownerId} value={o.ownerId}>{o.displayName}</option>
            ))}
          </select>
        </div>
        {relation !== "spouse_of" ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            What kind of {relation === "parent_of" ? "parent" : "child"}
            <select className="field w-auto max-w-56 font-normal" name="parentType" defaultValue="biological">
              {PARENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn btn-primary" type="submit" disabled={busy}>Add the link</button>
          <Said result={result} done="Linked." />
        </div>
      </Form>
    </section>
  );
}

function Said({ result, done }: { result: Done | null; done: string }) {
  if (!result) return null;
  return result.ok ? (
    <p role="status" className="text-sm text-gray-700">{done}</p>
  ) : (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">{result.problem}</p>
  );
}
