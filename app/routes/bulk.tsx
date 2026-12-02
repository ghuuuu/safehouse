import { useState } from "react";
import { Link } from "react-router";
import { sql } from "drizzle-orm";

import type { Route } from "./+types/bulk";
import { ACCEPTED_TYPES, CATEGORIES, MAX_UPLOAD_BYTES, categoryName, type Category } from "../documents";
import { Combobox } from "../combobox";
import { KIND_OPTIONS, categoryFor, ownerOptions } from "../document-kinds";
import { kindFromName } from "../kind-detect";
import { Masthead, Page } from "../masthead";
import { withVault } from "../session.server";

export function meta() {
  return [{ title: "File many — SafeHouse" }];
}

type OwnerOption = { id: string; displayName: string; kind: string };

/**
 * How this surface enforces access.
 *
 * The owner list is policy-filtered like /upload's, which is presentation. The
 * decision is made per file in `bulk.file.ts`, where `records_write` refuses an
 * owner the filer cannot see. Nothing is sent until every file has an owner
 * and a category. A file's name is read in the browser only to guess what
 * kind of paper it is ("KTP Budi.jpg" is a KTP); the name is never sent.
 */
export async function loader({ request }: Route.LoaderArgs) {
  return withVault(request, async (db, user) => {
    const rows = await db.execute<OwnerOption>(sql`
      select id, display_name as "displayName", kind
      from owners
      where archived_at is null
      order by kind, display_name
    `);
    return { owners: [...rows], canFile: user.role === "admin" || user.role === "individual" };
  });
}

type Status = "waiting" | "filing" | "filed" | "refused";

type Row = {
  key: number;
  file: File;
  ownerId: string;
  category: Category;
  title: string;
  /** "What is it?" was guessed from the file name, not typed. */
  guessed: boolean;
  status: Status;
  message?: string;
  intakeId?: string;
  proposed?: number;
};

const MB = Math.round(MAX_UPLOAD_BYTES / 1024 / 1024);

export default function Bulk({ loaderData }: Route.ComponentProps) {
  const { owners, canFile } = loaderData;
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [allOwner, setAllOwner] = useState("");
  const [allCategory, setAllCategory] = useState<Category | "">("");

  const update = (key: number, change: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const add = (files: FileList | null) => {
    if (!files) return;
    const start = rows.length ? Math.max(...rows.map((r) => r.key)) + 1 : 0;
    setRows([
      ...rows,
      ...[...files].map((file, i) => {
        const guess = kindFromName(file.name);
        return {
          key: start + i,
          file,
          ownerId: allOwner,
          category: (guess?.category ?? (allCategory || "general")) as Category,
          title: guess?.title ?? "",
          guessed: Boolean(guess),
          status: "waiting" as const,
        };
      }),
    ]);
  };

  const waiting = rows.filter((row) => row.status === "waiting" || row.status === "refused");
  const unassigned = waiting.filter((row) => !row.ownerId).length;

  // ponytail: one file at a time. Parallel requests would be faster and would
  // also run several Tesseract reads at once on a small home server.
  const ownerChoices = ownerOptions(owners);

  const fileAll = async () => {
    setRunning(true);
    for (const row of waiting) {
      update(row.key, { status: "filing", message: undefined });
      const body = new FormData();
      body.append("file", row.file);
      body.append("ownerId", row.ownerId);
      body.append("category", row.category);
      body.append("title", row.title);

      try {
        const response = await fetch("/bulk/file", { method: "POST", body });
        const answer = response.headers.get("content-type")?.includes("json")
          ? await response.json()
          : { error: "Signed out, or the server did not answer. Sign in and try again." };

        if (response.ok && answer.intakeId) {
          update(row.key, { status: "filed", intakeId: answer.intakeId, proposed: answer.proposed });
        } else {
          update(row.key, { status: "refused", message: answer.error ?? "Not sent." });
        }
      } catch {
        update(row.key, { status: "refused", message: "The connection dropped. Try again." });
      }
    }
    setRunning(false);
  };

  const filed = rows.filter((row) => row.status === "filed").length;
  const refused = rows.filter((row) => row.status === "refused").length;

  if (!canFile) {
    return (
      <>
        <Masthead title="File many" />
        <Page narrow>
          <p className="sheet p-5 text-sm text-gray-500">
            Your account can read the vault but not add to it.
          </p>
        </Page>
      </>
    );
  }

  return (
    <>
      <Masthead title="File many">
        <nav className="flex gap-4 text-sm">
          <Link className="btn btn-secondary btn-sm" to="/upload">File one</Link>
        </nav>
      </Masthead>

      <Page>
        <p className="-mb-2 max-w-prose text-base text-gray-700">
          Pick the files and say whose each one is. What each one is gets guessed from its file name, or from
          what is printed on it once read; change any guess. Each is encrypted, read for
          dates and numbers, and waits under Unfinished until somebody checks it and files it as a PDF. Up to{" "}
          <span className="font-mono">{MB}</span> MB each, PDF or a photo.
        </p>

        <label className="sheet flex flex-col gap-2 p-5 text-sm font-medium md:p-6">
          Files
          <input
            type="file"
            multiple
            disabled={running}
            accept={ACCEPTED_TYPES.join(",")}
            onChange={(event) => {
              add(event.target.files);
              event.target.value = "";
            }}
            className="font-normal"
          />
        </label>

        {rows.length > 0 ? (
          <>
            <fieldset disabled={running} className="sheet flex flex-wrap items-end gap-3 p-4 text-sm md:px-5">
              <legend className="index px-1 text-gray-500">Apply to every file not yet filed</legend>
              <div className="flex w-full flex-col gap-1.5 font-medium sm:w-72">
                Whose
                <Combobox name="allOwner" label="Whose, for every file" placeholder="Search a person or business" options={ownerChoices} onPick={(o) => setAllOwner(o.value)} />
              </div>
              <label className="flex flex-col gap-1.5 font-medium">
                Where it belongs
                <select value={allCategory} onChange={(e) => setAllCategory(e.target.value as Category)} className="field w-auto font-normal">
                  <option value="">— as guessed</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{categoryName(c)}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  setRows((current) =>
                    current.map((row) =>
                      row.status === "filed"
                        ? row
                        : { ...row, ownerId: allOwner || row.ownerId, category: (allCategory || row.category) as Category },
                    ),
                  )
                }
              >
                Apply
              </button>
            </fieldset>

            {/* Rows, not a table: a scrolling table would clip the search lists. Stacked on a phone. */}
            <div className="sheet">
              <div className="hidden border-b border-gray-200 px-5 pb-2 pt-4 text-left text-gray-500 xl:grid xl:grid-cols-[minmax(7rem,1fr)_minmax(9rem,1fr)_minmax(10rem,1.2fr)_8.5rem_7.5rem_auto] xl:gap-3">
                <span className="index">File (not stored)</span>
                <span className="index">Whose</span>
                <span className="index">What is it</span>
                <span className="index">Where it belongs</span>
                <span className="index">Outcome</span>
                <span />
              </div>
              {rows.map((row) => {
                const locked = running || row.status === "filed" || row.status === "filing";
                return (
                  <div
                    key={row.key}
                    className="grid grid-cols-1 gap-3 border-b border-gray-200 px-4 py-4 text-sm last:border-b-0 sm:grid-cols-2 xl:grid-cols-[minmax(7rem,1fr)_minmax(9rem,1fr)_minmax(10rem,1.2fr)_8.5rem_7.5rem_auto] xl:items-start xl:px-5"
                  >
                    <div className="min-w-0 font-semibold sm:col-span-2 xl:col-span-1 xl:pt-2" title={row.file.name}>
                      <span className="block truncate">{row.file.name}</span>
                      <span className="block font-mono text-xs font-normal text-gray-500">{Math.max(1, Math.round(row.file.size / 1024))} KB</span>
                    </div>
                    <fieldset disabled={locked} className="min-w-0">
                      <Combobox
                        // Remounted when "Apply" changes it, so the box shows the new owner.
                        key={`owner-${row.key}-${row.ownerId}`}
                        name={`owner-${row.key}`}
                        label={`Whose is ${row.file.name}`}
                        placeholder="Whose is it?"
                        options={ownerChoices}
                        defaultValue={row.ownerId}
                        onPick={(o) => update(row.key, { ownerId: o.value })}
                      />
                    </fieldset>
                    <fieldset disabled={locked} className="min-w-0">
                      <Combobox
                        name={`title-${row.key}`}
                        label={`What is ${row.file.name}`}
                        free
                        placeholder="Recognised when read"
                        options={KIND_OPTIONS}
                        defaultValue={row.title}
                        onPick={(o) => update(row.key, { category: categoryFor(o.label) ?? row.category })}
                        onText={(text) => update(row.key, { title: text.slice(0, 200), guessed: false })}
                      />
                      {row.guessed ? <span className="mt-1 block text-xs text-gray-500">Guessed from the file name</span> : null}
                    </fieldset>
                    <select
                      aria-label={`Where ${row.file.name} belongs`}
                      value={row.category}
                      disabled={locked}
                      onChange={(e) => update(row.key, { category: e.target.value as Category })}
                      className="field w-full"
                    >
                      {CATEGORIES.map((c) => <option key={c} value={c}>{categoryName(c)}</option>)}
                    </select>
                    <div aria-live="polite" className="xl:pt-2">
                      {row.status === "waiting" ? <span className="text-gray-500">not sent yet</span> : null}
                      {row.status === "filing" ? <span>sending and reading…</span> : null}
                      {row.status === "filed" ? (
                        <span className="flex flex-col items-start gap-1.5">
                          <Link className="stamp stamp-soon hover:text-gray-900" to={`/intake/${row.intakeId}`}>to check</Link>
                          <span className="block text-xs text-gray-500">
                            {row.proposed ? `${row.proposed} field(s) proposed, unconfirmed` : "nothing read"}
                          </span>
                        </span>
                      ) : null}
                      {row.status === "refused" ? (
                        <span className="flex max-w-64 flex-col items-start gap-1.5">
                          <span className="stamp stamp-warn">Not sent</span>
                          <span className="text-xs text-red-700 dark:text-red-400">{row.message}</span>
                        </span>
                      ) : null}
                    </div>
                    <div>
                      {locked ? null : (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                        >
                          remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                disabled={running || waiting.length === 0 || unassigned > 0}
                onClick={fileAll}
                className="btn btn-primary"
              >
                {running ? "Sending…" : `Send ${waiting.length} ${waiting.length === 1 ? "document" : "documents"}`}
              </button>
              <p className="max-w-prose text-sm text-gray-500" aria-live="polite">
                {unassigned > 0 ? `${unassigned} still need an owner. ` : ""}
                {filed + refused > 0 ? `Sent ${filed}${refused ? `, ${refused} not sent` : ""}.` : ""}
              </p>
            </div>
            <p className="-mt-4 max-w-prose text-xs text-gray-500">
              Dates and numbers the reader finds are proposals. Each document is filed only when somebody has
              checked its pages and details and pressed File it.
            </p>
          </>
        ) : null}
      </Page>
    </>
  );
}
