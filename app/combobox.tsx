/**
 * A text box that filters a list as you type: the ARIA 1.2 combobox pattern,
 * by hand rather than a library, because it is one component and the pattern
 * is short. Arrow keys move, Enter picks, Escape closes; the list is announced
 * through `aria-activedescendant`, so focus never leaves the box.
 *
 * Two modes. `free` submits whatever was typed under `name` (a document's
 * name, where the list is only suggestions). Otherwise the box is for finding,
 * and a hidden input submits the picked option's value (an owner id); typing
 * without picking leaves nothing chosen, and a required box says so.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";

export type ComboOption = { value: string; label: string; group?: string; hint?: string };

export function Combobox({
  name,
  options,
  defaultValue = "",
  required = false,
  free = false,
  placeholder,
  onPick,
  onText,
  label,
}: {
  name: string;
  options: ComboOption[];
  /** A value (or, in `free` mode, the text) to start with. */
  defaultValue?: string;
  required?: boolean;
  free?: boolean;
  placeholder?: string;
  onPick?: (option: ComboOption) => void;
  /** Every change of the text, typed or picked. */
  onText?: (text: string) => void;
  label: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const start = free ? defaultValue : (options.find((o) => o.value === defaultValue)?.label ?? "");
  const [text, setText] = useState(start);
  const [value, setValue] = useState(free ? "" : defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    // Once something is picked, the box shows its label: list everything again.
    if (!q || (!free && options.some((o) => o.value === value && o.label === text))) return options;
    return options.filter((o) => `${o.label} ${o.group ?? ""}`.toLowerCase().includes(q));
  }, [text, options, free, value]);

  useEffect(() => {
    if (!free && required) input.current?.setCustomValidity(value ? "" : `Pick from the list.`);
  }, [free, required, value]);

  const pick = (option: ComboOption) => {
    setText(option.label);
    if (!free) setValue(option.value);
    setOpen(false);
    onPick?.(option);
    onText?.(option.label);
  };

  return (
    <div className="relative">
      <input
        ref={input}
        id={`${id}-box`}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined}
        name={free ? name : undefined}
        required={required}
        maxLength={200}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        className="field w-full font-normal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onText?.(e.target.value);
          if (!free) setValue("");
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, shown.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && open && shown[active]) {
            e.preventDefault();
            pick(shown[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {free ? null : <input type="hidden" name={name} value={value} />}
      {open && shown.length > 0 ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          className="sheet absolute z-20 mt-1 max-h-72 w-full overflow-auto py-1 text-sm shadow-lg"
        >
          {shown.map((option, i) => (
            <li
              key={option.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: it lands before the box's blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(option);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2 ${i === active ? "bg-[var(--accent-tint)]" : ""}`}
            >
              <span>{option.label}</span>
              {option.hint ?? option.group ? <span className="text-xs text-gray-500">{option.hint ?? option.group}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
