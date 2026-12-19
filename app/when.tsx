/**
 * Dates, written one way everywhere: "31 January 2029".
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * A calendar date from "2029-01-31". By hand rather than `toLocaleString`,
 * so the server and the browser print the same thing.
 */
export function longDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** "2029-01-31" as it is typed in Indonesia: "31-01-2029". */
export function dayFirst(iso: string): string {
  const [year, month, day] = iso.split("-");
  return year && month && day ? `${day}-${month}-${year}` : iso;
}

/**
 * What somebody typed, day first ("31-01-2029", "31/1/2029", "31.01.2029",
 * "31012029"), as "2029-01-31". Empty for empty, null for anything that is not
 * a real date — 31-02 included.
 */
export function fromDayFirst(text: string): string | null {
  const typed = text.trim();
  if (typed === "") return "";
  const match = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(typed) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(typed);
  if (!match) return null;
  const [day, month, year] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * A moment, in the reader's own time zone, as a long date and a time.
 *
 * The server and the browser format a date differently (different zone,
 * different locale), so the text is allowed to differ at hydration: the server
 * renders its guess, the browser corrects it, and React is told that is fine.
 */
export function When({ at }: { at: string | Date }) {
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} suppressHydrationWarning>
      {date.toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}
    </time>
  );
}
