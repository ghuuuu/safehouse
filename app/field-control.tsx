import { useId } from "react";

import type { FieldDef } from "./document-fields";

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
  const date = def.type === "date";
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      <span className="flex flex-wrap items-center gap-2">
        {def.label}
        {badge}
      </span>
      <input
        name={def.key}
        type={date ? "date" : "text"}
        defaultValue={value}
        list={def.options ? list : undefined}
        autoComplete="off"
        spellCheck={false}
        maxLength={500}
        className={"field font-normal" + (date ? " font-mono" : "")}
      />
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
