import { useRef, useState } from "react";
import { Form, Link, redirect, useFetcher, useNavigation } from "react-router";

import type { Route } from "./+types/record.$documentId";
import { ACTIONS, record as logEvent } from "../activity.server";
import { findFile, readFileContents } from "../download.server";
import { CategoryMark } from "../folder-tab";
import { Icon } from "../icons";
import { Masthead, Page } from "../masthead";
import { readDocument } from "../ocr.server";
import { fieldsFor, readKind, type FieldDef } from "../document-fields";
import { FieldControl } from "../field-control";
import {
  findRecordView,
  isFieldKey,
  revealIdentifier,
  saveExtraction,
  saveFields,
  saveProposals,
} from "../record.server";
import { reference } from "../reference";
import { withVault } from "../session.server";
import { longDate } from "../when";

export function meta({ data }: Route.MetaArgs) {
  return [{ title: data ? `${data.view.title} — SafeHouse` : "SafeHouse" }];
}

/**
 * How this surface enforces access.
 *
 * The queries behind `findRecordView` carry no permission logic. They select
 * from documents, records, owners, subcategories and document_files, every one
 * of which has row-level security, so a document this person may not see
 * produces no row and the page is a 404 — indistinguishable from a document
 * that was never there, which is the correct amount to reveal.
 *
 * The passport number is not in the payload this loader returns. Not masked,
 * not starred out: absent (CLAUDE.md). The page is told whether a number is on
 * file and nothing more. Asking for it is a separate request that costs a
 * password check and a line in the activity log, and the log line is written
 * first, in the same transaction, so a reveal that could not be recorded does
 * not happen (D14).
 *
 * Edits go through `withVault`, never the viewed vault, and the update policy
 * re-checks the document against the same predicate on the way in. `canEdit`
 * only decides whether to offer the Edit button; a third party who posts the
 * form anyway changes nothing, and is told so.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  const url = new URL(request.url);

  return withVault(request, async (db, user) => {
    const view = await findRecordView(db, params.documentId);

    if (!view) {
      throw new Response("No such document.", { status: 404 });
    }

    // The same roles `documents_update` lets through (0007, may_file).
    const canEdit = user.role === "admin" || user.role === "individual";

    return {
      view,
      canEdit,
      editing: canEdit && url.searchParams.has("edit"),
      saved: url.searchParams.has("saved"),
    };
  });
}

export async function action({ request, params }: Route.ActionArgs) {
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "save");

  if (intent === "reveal") {
    // No second password: being signed in is enough to see a number you may
    // see (owner's decision, 2026-12-02). The reveal is still logged (D14).
    return withVault(request, async (db) => {
      return { revealed: await revealIdentifier(db, params.documentId) };
    });
  }

  if (intent === "read") {
    return withVault(request, async (db) => {
      const view = await findRecordView(db, params.documentId);
      const first = view?.pages[0];

      if (!first) {
        return { read: "There is nothing scanned behind this one to read." };
      }

      const row = await findFile(db, first.id);
      if (!row) return { read: "That page could not be opened." };

      // Logged before anything is decrypted, in the same transaction, like
      // every other time this vault opens a document (D14).
      await logEvent(db, {
        action: ACTIONS.documentRead,
        subjectType: "document",
        subjectId: params.documentId,
      });

      const bytes = await readFileContents(row);
      const result = await readDocument(bytes, row.mime);
      // Then what this kind of paper prints where (document-fields.ts).
      const saved = await saveProposals(db, params.documentId, [...result.proposals, ...readKind(view!.title, result.text)]);

      if (result.terms) {
        await saveExtraction(db, params.documentId, result.terms);
      }

      const kept = saved.keptBecauseConfirmed.length
        ? " Left alone what you had already confirmed."
        : "";
      const filled = saved.written.length
        ? "Filled in " + saved.written.length + " field(s), unconfirmed."
        : "Nothing new to fill in.";

      return { read: result.how + " " + filled + kept };
    });
  }

  const values = Object.fromEntries(
    [...form.keys()].filter(isFieldKey).map((field) => [field, String(form.get(field) ?? "")]),
  );
  // The number box is always empty (the number is never sent here), so empty
  // means "leave it", not "clear it".
  if (!values.identifier?.trim()) delete values.identifier;

  const changed = await withVault(request, (db) => saveFields(db, params.documentId, values));
  if (!changed) return { error: "You can read this document but not change it." };

  // Back to reading, so what was just saved is what is shown.
  return redirect(`/record/${params.documentId}?saved`);
}

const isDate = (def: FieldDef) => def.type === "date";

export default function RecordScreen({ loaderData, actionData }: Route.ComponentProps) {
  const { view, canEdit, editing, saved } = loaderData;
  const here = `/record/${view.document.id}`;

  // The reader's notes, which are notes and not facts about the world: the
  // vault quotes them and never asserts them (D28).
  const extraction = view.extraction as {
    facts?: { label: string; value: string; page: number }[];
    signposts?: { heading: string; page: number }[];
  };
  const facts = extraction.facts ?? [];
  const signposts = extraction.signposts ?? [];

  // This kind's fields (document-fields.ts); the number is drawn on its own.
  const defs = fieldsFor(view.title);
  const shown = defs.filter((def) => def.key !== "identifier");
  const numberDef = defs.find((def) => def.key === "identifier");
  const values: Record<string, string | null> = {
    ...view.document.details,
    document_date: view.document.documentDate,
    issued_on: view.document.issuedOn,
    expires_on: view.document.expiresOn,
    issuer_country: view.document.issuerCountry,
    place_of_issue: view.document.placeOfIssue,
    original_location_note: view.document.originalLocationNote,
  };
  const unconfirmed = shown.map((def) => def.key).filter(
    (field) => values[field] && !view.document.confirmedFields.includes(field),
  );
  const current = view.versions.find((version) => version.isCurrent);
  const expired = view.versions.find((version) => version.id === view.document.id)?.expired ?? false;

  return (
    <>
      <Masthead
        title={view.title}
        serial={
          <>
            {reference(view.category, view.document.id)} · {view.ownerName ?? "owner not shown to you"}
          </>
        }
      />

      <Page>
        {!view.document.isCurrent && current ? (
          <p className="sheet px-4 py-3 text-sm md:px-5">
            This is an older version (version {view.document.versionNo}).{" "}
            <Link className="underline" to={`/record/${current.id}`}>
              See the current one
            </Link>
          </p>
        ) : null}

        <p className="-mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600">
          <CategoryMark category={view.category} />
          <span className="capitalize">{view.category}</span>
          {view.subcategory ? <><span aria-hidden className="text-gray-400">·</span><span>{view.subcategory}</span></> : null}
          {view.isPrivate ? <span className="stamp stamp-quiet ml-1">Private</span> : null}
        </p>

        <div className="@container"><div className="grid gap-4 @4xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @4xl:items-start @4xl:gap-6">
        <Viewer pages={view.pages} title={view.title} />

        <section aria-labelledby="what-it-says" className="sheet flex flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-gray-200 px-4 pb-2 pt-4 md:px-5">
            <h2 id="what-it-says" className="text-2xl font-semibold tracking-[-0.02em]">What it says</h2>
            {canEdit && !editing ? (
              <Link className="btn btn-secondary btn-sm" to={`${here}?edit`}>
                Edit
              </Link>
            ) : null}
          </div>

          {saved && !editing ? <p role="status" className="px-4 pt-3 text-sm text-gray-500 md:px-5">Saved.</p> : null}

          {editing ? (
            <EditDetails
              defs={shown}
              numberDef={numberDef}
              values={values}
              confirmed={view.document.confirmedFields}
              cancel={here}
              hasPages={view.pages.length > 0}
              message={actionData && "read" in actionData ? actionData.read : null}
              error={actionData && "error" in actionData ? actionData.error : null}
            />
          ) : (
            <>
              {unconfirmed.length > 0 ? (
                <p className="mx-4 mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100 md:mx-5">
                  {unconfirmed.length === 1 ? "One detail was" : `${unconfirmed.length} details were`} read from the scan
                  and nobody has checked {unconfirmed.length === 1 ? "it" : "them"} yet.{" "}
                  {canEdit ? (
                    <Link className="inline-block py-1 underline" to={`${here}?edit`}>
                      Check {unconfirmed.length === 1 ? "it" : "them"}
                    </Link>
                  ) : null}
                </p>
              ) : null}

              <dl className="text-sm">
                {shown.filter((def) => values[def.key]).map((def) => {
                  const field = def.key;
                  const value = values[field];
                  return (
                    <div key={field} className="grid grid-cols-[minmax(0,7rem)_1fr] items-baseline gap-3 sm:grid-cols-[minmax(0,9rem)_1fr] border-b border-gray-200 px-4 py-1.5 md:px-5">
                      <dt className="index text-gray-500">{def.label}</dt>
                      <dd className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {value ? (
                          <span className={isDate(def) ? "font-mono font-medium" : "font-medium"}>
                            {isDate(def) ? longDate(value) : value}
                          </span>
                        ) : (
                          <span className="text-gray-500">Not recorded</span>
                        )}
                        {field === "expires_on" && value && expired ? (
                          <span className="stamp stamp-warn">expired</span>
                        ) : null}
                        {value && unconfirmed.includes(field) ? (
                          <span className="stamp stamp-soon">unconfirmed</span>
                        ) : null}
                      </dd>
                    </div>
                  );
                })}
                {numberDef || view.document.hasIdentifier ? (
                  <div className="grid grid-cols-[minmax(0,7rem)_1fr] items-baseline gap-3 sm:grid-cols-[minmax(0,9rem)_1fr] border-b border-gray-200 px-4 py-1.5 md:px-5">
                    <dt className="index text-gray-500">{numberDef?.label ?? "Number"}</dt>
                    <dd>
                      <MaskedNumber hasIdentifier={view.document.hasIdentifier} />
                    </dd>
                  </div>
                ) : null}
                {shown.some((def) => !values[def.key]) ? (
                  <div className="flex flex-col gap-0.5 px-4 py-2 md:px-5">
                    <dt className="index text-gray-500">Not recorded</dt>
                    <dd className="text-xs text-gray-500">
                      {shown
                        .filter((def) => !values[def.key])
                        .map((def) => def.label)
                        .join(", ")}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </>
          )}
        </section>

        </div></div>

        {facts.length > 0 ? (
          <section aria-labelledby="insurer" className="sheet flex flex-col">
            <div className="border-b border-gray-200 px-4 pb-2 pt-4 md:px-5">
              <h2 id="insurer" className="text-2xl font-semibold tracking-[-0.02em]">What your insurer wrote</h2>
            </div>
            <p className="border-b border-gray-200 px-4 py-3 text-xs text-gray-500 md:px-5">
              Quoted exactly, with their own wording and the page. Nothing here is
              added up or interpreted — where a policy states several figures, all
              of them are shown.
            </p>
            <ul className="text-sm">
              {facts.map((fact, index) => (
                <li
                  key={`${fact.label}-${index}`}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-200 px-4 py-3 last:border-b-0 md:px-5"
                >
                  <span>
                    <span className="text-gray-500">{fact.label}</span>{" "}
                    <strong className="font-semibold">{fact.value}</strong>
                  </span>
                  <span className="text-xs text-gray-500">page <span className="font-mono">{fact.page}</span></span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {signposts.length > 0 ? (
          <section aria-labelledby="conditions" className="flex flex-col gap-3">
            <div className="border-b border-gray-200 pb-2">
              <h2 id="conditions" className="text-2xl font-semibold tracking-[-0.02em]">Where the conditions are</h2>
            </div>
            <p className="text-xs text-gray-500 max-w-prose">
              Headings found in the document. SafeHouse does not read these for
              you — it tells you which page to turn to.
            </p>
            <ul className="flex flex-wrap gap-2 text-sm">
              {signposts.map((signpost, index) => (
                <li
                  key={`${signpost.heading}-${index}`}
                  className="rounded-sm border border-gray-300 bg-white px-2.5 py-1.5"
                >
                  {signpost.heading}
                  <span className="ml-2 text-xs text-gray-500">p. <span className="font-mono">{signpost.page}</span></span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {view.versions.length > 1 ? (
          <section aria-labelledby="versions" className="sheet flex flex-col">
            <div className="flex items-baseline justify-between gap-4 border-b border-gray-200 px-4 pb-2 pt-4 md:px-5">
              <h2 id="versions" className="text-2xl font-semibold tracking-[-0.02em]">Versions</h2>
              <span className="text-xs text-gray-500"><span className="font-mono">{view.versions.length}</span> versions</span>
            </div>
            <ul className="text-sm">
              {view.versions.map((version) => (
                <li
                  key={version.id}
                  className="relative grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-b border-gray-200 px-4 py-3 last:border-b-0 hover:bg-gray-50 md:px-5"
                >
                  <Link
                    className={"row-link inline-flex items-center gap-1 no-underline " + (version.id === view.document.id ? "font-semibold text-gray-950" : "text-gray-900 hover:text-accent")}
                    to={`/record/${version.id}`}
                  >
                    Version {version.versionNo}
                    {version.isCurrent ? " (current)" : ""}
                    {version.id === view.document.id ? null : <Icon name="next" size={14} className="text-gray-500" />}
                  </Link>
                  <span className="justify-self-end">
                    {version.isCurrent ? null : <span className="stamp stamp-quiet">Superseded</span>}
                  </span>
                  <span className="col-span-2 text-xs text-gray-500">
                    <span className="font-mono">{version.pageCount}</span> {version.pageCount === 1 ? "page" : "pages"}
                    {version.expiresOn ? (
                      <> · {version.expired ? "expired" : "expires"} <span className="font-mono">{longDate(version.expiresOn)}</span></>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <Link className="inline-flex items-center gap-1 self-start py-2 text-sm text-gray-500 no-underline hover:text-gray-900" to="/vault">
          <Icon name="back" size={14} />
          Back to the vault
        </Link>
      </Page>
    </>
  );
}

/**
 * The pages themselves, beside what they say. A PDF is drawn on the server a
 * page at a time as a picture (`/file/:id?view&page=n`), so it shows on a
 * phone too, where a framed PDF is only an "Open" button. Pages stack and
 * scroll; the next one is asked for once the last has loaded, and a 404 means
 * that was the end. Pinch zooms on a phone; the buttons zoom elsewhere.
 * Opening a file is logged as a view (D14); viewing needs no password.
 */
function Viewer({ pages, title }: { pages: { id: string; pageNo: number; mime: string }[]; title: string }) {
  const [at, setAt] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [shown, setShown] = useState(1);
  const [ended, setEnded] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const page = pages[at];
  const isPdf = page?.mime === "application/pdf";
  const pick = (next: number) => {
    setAt(next);
    setShown(1);
    setEnded(false);
  };

  if (!page) {
    return (
      <section aria-label="The document" className="sheet">
        <p className="px-4 py-5 text-sm text-gray-500 md:px-5">Nothing scanned behind this one yet.</p>
      </section>
    );
  }

  return (
    <section aria-label="The document" className="sheet flex min-w-0 flex-col @4xl:sticky @4xl:top-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-3 py-2 text-sm">
        {pages.length > 1 ? (
          <span className="flex items-center gap-1">
            <button type="button" className="btn btn-secondary btn-sm min-w-9" disabled={at === 0} onClick={() => pick(at - 1)} aria-label="Previous file">‹</button>
            <span className="px-1 text-gray-600"><span className="font-mono">{at + 1}</span>/<span className="font-mono">{pages.length}</span></span>
            <button type="button" className="btn btn-secondary btn-sm min-w-9" disabled={at === pages.length - 1} onClick={() => pick(at + 1)} aria-label="Next file">›</button>
          </span>
        ) : null}
        <span className="flex items-center gap-1">
          <button type="button" className="btn btn-secondary btn-sm min-w-9" disabled={zoom <= 100} onClick={() => setZoom(zoom - 50)} aria-label="Zoom out">−</button>
          <span className="w-12 text-center font-mono text-gray-600">{zoom}%</span>
          <button type="button" className="btn btn-secondary btn-sm min-w-9" disabled={zoom >= 300} onClick={() => setZoom(zoom + 50)} aria-label="Zoom in">+</button>
        </span>
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => frame.current?.requestFullscreen?.()}>Full screen</button>
          <a className="btn btn-secondary btn-sm no-underline" href={`/file/${page.id}`}>Download</a>
        </span>
      </div>
      <div ref={frame} className="max-h-[75vh] overflow-auto [@media(max-height:520px)]:max-h-[85vh] bg-gray-100 p-2 [:fullscreen&]:max-h-none dark:bg-gray-900">
        <div className="mx-auto flex flex-col gap-2" style={{ width: `${zoom}%`, maxWidth: `${(zoom / 100) * 40}rem` }}>
          {Array.from({ length: isPdf ? shown : 1 }, (_, n) => (
            <img
              key={`${page.id}-${n}`}
              src={`/file/${page.id}?view&page=${n}`}
              alt={`${title}, ${isPdf ? `page ${n + 1}` : `file ${at + 1}`}`}
              className="block h-auto w-full bg-white shadow-sm"
              onLoad={() => isPdf && n === shown - 1 && !ended && shown < 50 && setShown(shown + 1)}
              onError={(e) => {
                if (n > 0) {
                  setEnded(true);
                  setShown(n);
                } else e.currentTarget.alt = "This file could not be shown. Download it instead.";
              }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

/** The masked number, and its logged reveal (D14, D35). Its own request, never the page's. */
function MaskedNumber({ hasIdentifier }: { hasIdentifier: boolean }) {
  const reveal = useFetcher<{ revealed: string | null }>();

  if (reveal.data?.revealed) {
    return <code className="ink-in rounded-sm bg-gray-100 px-2 py-1 font-mono tracking-wider">{reveal.data.revealed}</code>;
  }
  if (!hasIdentifier) return <span className="text-gray-500">Not recorded</span>;

  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-gray-500">
        <span className="font-mono tracking-wider">••••••••</span> on file
      </span>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => reveal.submit({ intent: "reveal" }, { method: "post" })}
      >
        {reveal.state === "submitting" ? "Opening…" : "Reveal"}
      </button>
    </span>
  );
}

function EditDetails({
  defs,
  numberDef,
  values,
  confirmed,
  cancel,
  hasPages,
  message,
  error,
}: {
  defs: FieldDef[];
  numberDef?: FieldDef;
  values: Record<string, string | null>;
  confirmed: string[];
  cancel: string;
  hasPages: boolean;
  message: string | null;
  error: string | null;
}) {
  const busy = useNavigation().state !== "idle";

  return (
    // Keyed on the values, so a read from the scan that filled fields in
    // shows them rather than what the inputs held before.
    <Form
      key={JSON.stringify(values)}
      method="post"
      className="flex flex-col gap-4 p-4 md:p-5"
    >
      <p className="text-sm text-gray-500 max-w-prose">
        Saving confirms every detail left filled in. Clear anything that is wrong rather than leave it.
      </p>

      {defs.map((def) => (
        <FieldControl
          key={def.key}
          def={def}
          value={values[def.key] ?? ""}
          badge={values[def.key] && !confirmed.includes(def.key) ? <em className="stamp stamp-soon not-italic">unconfirmed</em> : null}
        />
      ))}

      {numberDef ? (
        <label className="flex flex-col gap-1 text-sm font-medium">
          {numberDef.label}
          {/* Never filled in: the number is not sent to this page. Typing replaces it. */}
          <input name="identifier" autoComplete="off" spellCheck={false} placeholder="Type to replace the number on file" className="field font-mono font-normal" />
        </label>
      ) : null}

      {message ? <p role="status" className="text-sm text-gray-500">{message}</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="btn btn-primary">
          Save
        </button>
        <Link className="btn btn-secondary" to={cancel}>
          Cancel
        </Link>
        {hasPages ? (
          <button type="submit" name="intent" value="read" className="py-2 text-sm text-gray-500 underline">
            Read it from the scan
          </button>
        ) : null}
      </div>
    </Form>
  );
}
