import { useEffect, useId, useRef, useState } from "react";

import type { FieldDef } from "./document-fields";
import { dayFirst, fromDayFirst } from "./when";

/**
 * A date typed day first, DD-MM-YYYY, whatever language the browser is in. A
 * browser's own date box writes the date in the browser's order, which on an
 * English phone is month first. The form still sends "2029-01-31" under `name`,
 * so nothing on the server changes; the calendar button opens the browser's
 * own picker.
 */
export function DateInput({ name, value }: { name: string; value: string }) {
  const [typed, setTyped] = useState(value ? dayFirst(value) : "");
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const iso = fromDayFirst(typed);
  // A date that is not one stops the form here rather than at the database.
  useEffect(() => {
    box.current?.setCustomValidity(iso === null ? "Write the date as DD-MM-YYYY, day first." : "");
  }, [iso]);
  return (
    <span className="relative flex items-center gap-2">
      <input
        ref={box}
        type="text"
        inputMode="numeric"
        placeholder="DD-MM-YYYY"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        maxLength={10}
        className="field min-w-0 flex-1 font-mono font-normal"
      />
      <input type="hidden" name={name} value={iso ?? ""} />
      <button
        type="button"
        className="btn btn-secondary shrink-0 px-2.5"
        aria-label="Pick from a calendar"
        onClick={() => picker.current?.showPicker?.()}
      >
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4" aria-hidden="true">
          <rect x="3" y="4.5" width="14" height="12" rx="1.5" />
          <path d="M3 8.5h14M7 3v3M13 3v3" />
        </svg>
      </button>
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={iso ?? ""}
        onChange={(event) => setTyped(event.target.value ? dayFirst(event.target.value) : "")}
        className="pointer-events-none absolute right-0 bottom-0 h-px w-px opacity-0"
      />
    </span>
  );
}

/**
 * One field of a paper, as an input: a date picker for a date, a text box
 * with suggestions where the paper has a short list of answers (agama, golongan
 * darah), and a plain text box otherwise. Not for the sealed number, which each
 * form draws itself because it is never sent to the page.
 */
export function FieldControl({
  def,
  value,
  badge,
  note,
}: {
  def: FieldDef;
  value: string;
  badge?: React.ReactNode;
  note?: string;
}) {
  const list = useId();
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      <span className="flex flex-wrap items-center gap-2">
        {def.label}
        {badge}
      </span>
      {def.type === "date" ? (
        <DateInput name={def.key} value={value} />
      ) : (
        <input
          name={def.key}
          type="text"
          defaultValue={value}
          list={def.options ? list : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          className="field font-normal"
        />
      )}
      {def.options ? (
        <datalist id={list}>
          {def.options.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      ) : null}
      {note ? <span className="text-xs font-normal text-gray-500">{note}</span> : null}
    </label>
  );
}
