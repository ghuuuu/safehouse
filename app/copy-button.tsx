import { useEffect, useState } from "react";

import { Icon } from "./icons";

/** Put `text` on the clipboard. The browser's own API, with the old way for a page it refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;opacity:0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/** A small icon button; says "Copied" for a moment after. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(false), 1500);
    return () => window.clearTimeout(t);
  }, [done]);

  return (
    <IconButton
      label={done ? "Copied" : `Copy ${label}`}
      icon={done ? "check" : "copy"}
      onClick={async () => setDone(await copyText(text))}
      className={done ? "text-accent" : ""}
    />
  );
}

/** A quiet square button with an icon, big enough for a thumb, and a label for everybody else. */
export function IconButton({
  label,
  icon,
  onClick,
  className = "",
  pressed,
  disabled,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]["name"];
  onClick: () => void;
  className?: string;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`-my-2 inline-grid size-9 shrink-0 place-items-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50 ${className}`}
    >
      <Icon name={icon} size={17} />
    </button>
  );
}
