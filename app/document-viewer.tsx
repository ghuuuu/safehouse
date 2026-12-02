import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";

type File = { id: string; pageNo: number; mime: string };
/** How the full-screen viewer lays pages out, as a PDF reader does. */
type View = { scroll: "continuous" | "single"; spread: "one" | "two" | "cover" };

/** The hash that means "the document is open full screen". A history entry, so Back closes it. */
const OPEN = "#document";
const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
/** A page's width over its height until its picture has loaded. */
const A4 = 1 / Math.SQRT2;
const GAP = 8; // gap-2
const VIEW_KEY = "safehouse-viewer";

/** Which pages share a row: one each, two each, or two each after a cover on its own. */
function rowsOf(count: number, spread: View["spread"]): number[][] {
  const pages = [...Array(count).keys()];
  if (spread === "one") return pages.map((p) => [p]);
  const rows = spread === "cover" ? [[0]] : [];
  for (let p = spread === "cover" ? 1 : 0; p < count; p += 2) rows.push(pages.slice(p, p + 2));
  return rows;
}

/**
 * Each page's width over its height, asked of the server before any picture
 * is drawn, so a card is laid out as a card from the start and a PDF knows its
 * page count. Null until the answer comes; one A4 page if it never does.
 */
function usePageShapes(id: string | undefined) {
  const [shapes, setShapes] = useState<number[] | null>(null);
  useEffect(() => {
    if (!id) return;
    setShapes(null);
    let live = true;
    fetch(`/file/${id}?view&count`)
      .then((r) => (r.ok ? (r.json() as Promise<{ shapes: number[] }>) : { shapes: [A4] }))
      .then((d) => live && setShapes(d.shapes.length ? d.shapes : [A4]))
      .catch(() => live && setShapes([A4]));
    return () => {
      live = false;
    };
  }, [id]);
  return shapes;
}

/**
 * The pages themselves, beside their details on the record page. A PDF is
 * drawn on the server a page at a time as a picture (`/file/:id?view&page=n`),
 * so it shows on a phone too, where a framed PDF is only an "Open" button.
 *
 * Full screen is an overlay behind its own history entry (`#document`): the
 * phone's Back button, or the arrow in its corner, returns to the details. A
 * hash-only change runs no loader, so opening and closing it costs nothing.
 * Opening a file is logged as a view (D14); viewing needs no password (D46).
 */
export function DocumentViewer({ files, title }: { files: File[]; title: string }) {
  const [at, setAt] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();
  const open = location.hash === OPEN;
  const file = files[at];
  const shapes = usePageShapes(file?.id);
  const count = shapes?.length ?? null;
  // Each page's width over height: as drawn once seen, as the server said before.
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const aspectOf = (n: number) => aspects[`${file?.id}:${n}`] ?? shapes?.[n];
  const onAspect = (n: number, a: number) => setAspects((s) => (s[`${file.id}:${n}`] === a ? s : { ...s, [`${file.id}:${n}`]: a }));

  const close = () => {
    // Opened from a link or a reload there is nothing behind it to go back to.
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  };

  if (!file) {
    return (
      <section aria-label="The document" className="sheet">
        <p className="px-4 py-5 text-sm text-gray-500 md:px-5">Nothing scanned behind this one yet.</p>
      </section>
    );
  }

  const fileArrows =
    files.length > 1 ? (
      <span className="flex items-center gap-1">
        <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={at === 0} onClick={() => setAt(at - 1)} aria-label="Previous file">‹</button>
        <span className="px-1 font-mono text-sm">{at + 1}/{files.length}</span>
        <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={at === files.length - 1} onClick={() => setAt(at + 1)} aria-label="Next file">›</button>
      </span>
    ) : null;

  return (
    <section aria-label="The document" className="sheet flex min-w-0 flex-col @4xl:sticky @4xl:top-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-3 py-2 text-sm">
        {fileArrows}
        {count && count > 1 ? <span className="text-gray-500">{count} pages</span> : null}
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate(OPEN)}>Full screen</button>
          <a className="btn btn-secondary btn-sm no-underline" href={`/file/${file.id}`}>Download</a>
        </span>
      </div>
      {/* A tap opens it full screen, where it zooms; the button above does the same from a keyboard. */}
      <div
        onClick={() => navigate(OPEN)}
        className="block max-h-[75vh] cursor-zoom-in overflow-auto bg-gray-100 p-2 text-left [@media(max-height:520px)]:max-h-[85vh] dark:bg-gray-900"
      >
        <div className="mx-auto max-w-[40rem]">
          {count ? <Pages key={file.id} file={file} title={title} at={at} rows={rowsOf(count, "one")} first={0} spread="one" aspectOf={aspectOf} onAspect={onAspect} /> : null}
        </div>
      </div>

      {open ? (
        <FullScreen key={file.id} file={file} title={title} at={at} count={count ?? 1} arrows={fileArrows} aspectOf={aspectOf} onAspect={onAspect} onClose={close} />
      ) : null}
    </section>
  );
}

/**
 * Rows of pages. Every page is laid out at once at its shape (A4 until its
 * picture arrives) and fetched only when it nears the screen, so a long PDF
 * opens at once and the scrubber's positions hold.
 */
function Pages({
  file,
  title,
  at,
  rows,
  first,
  spread,
  aspectOf,
  onAspect,
}: {
  file: File;
  title: string;
  at: number;
  rows: number[][];
  /** The index of `rows[0]` among all rows, for `data-row`. */
  first: number;
  spread: View["spread"];
  aspectOf: (n: number) => number | undefined;
  onAspect: (n: number, a: number) => void;
}) {
  const isPdf = file.mime === "application/pdf";
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, r) => {
        const total = row.reduce((sum, n) => sum + (aspectOf(n) ?? A4), 0);
        return (
          <div key={row.join()} data-row={first + r} className="flex justify-center gap-2">
            {row.map((n) => {
              const a = aspectOf(n);
              return (
                <div
                  key={n}
                  className="min-w-0"
                  // Pages in a row share one height and fill it; a cover alone in a two-page view keeps a page's width.
                  style={{ flex: `${(a ?? A4) / total} 1 0%`, maxWidth: row.length === 1 && spread !== "one" ? `calc(50% - ${GAP / 2}px)` : undefined }}
                >
                  <img
                    src={`/file/${file.id}?view&page=${n}`}
                    loading={n < 2 ? "eager" : "lazy"}
                    alt={`${title}, ${isPdf ? `page ${n + 1}` : `file ${at + 1}`}`}
                    draggable={false}
                    // Its own shape always wins (`auto`); the known one holds the space until it arrives. Never stretched.
                    className="block h-auto w-full select-none bg-white object-contain shadow-sm"
                    style={{ aspectRatio: `auto ${a ?? A4}` }}
                    onLoad={(e) => onAspect(n, e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))}
                    onError={(e) => (e.currentTarget.alt = "This page could not be shown. Download the file instead.")}
                  />
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function readView(): View {
  try {
    const v = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? "{}") as Partial<View>;
    return { scroll: v.scroll === "single" ? "single" : "continuous", spread: v.spread === "two" || v.spread === "cover" ? v.spread : "one" };
  } catch {
    return { scroll: "continuous", spread: "one" };
  }
}

/**
 * The whole screen, with the pages in a scroller that zooms. The browser
 * scrolls and flings as it always does; only the zoom is ours.
 *
 * Laid out as a PDF reader: continuous or one page (or spread) at a time,
 * single pages or two side by side, with or without the cover on its own. The
 * choice is remembered on this device. Pages sit in the middle of the screen
 * until they are bigger than it. A scrubber down the right edge drags through
 * a long file; ‹ › and the arrow keys step, and one at a time a swipe does.
 *
 * Smooth because a gesture never re-lays the page out while it runs: the pages
 * are scaled with a CSS transform anchored on the point between the fingers,
 * so that point stays under them, and moving both fingers pans. When the
 * fingers lift, the zoom is made real: the pages are laid out at the new width
 * and the scroll moved so nothing on screen shifts. Pinching past the limits
 * gives a little and springs back. Two fingers pinch, a double tap toggles,
 * Ctrl and the wheel (or a trackpad pinch) zoom on a desktop, − / + step.
 */
function FullScreen({
  file,
  title,
  at,
  count,
  arrows,
  aspectOf,
  onAspect,
  onClose,
}: {
  file: File;
  title: string;
  at: number;
  count: number;
  arrows: React.ReactNode;
  aspectOf: (n: number) => number | undefined;
  onAspect: (n: number, a: number) => void;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const [zoom, setZoom] = useState(1);
  const [view, setViewState] = useState<View>({ scroll: "continuous", spread: "one" });
  /** The first page of the row on screen: survives a change of view. */
  const [page, setPage] = useState(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [scrubbing, setScrubbing] = useState(false);

  const rows = useMemo(() => rowsOf(count, view.spread), [count, view.spread]);
  const row = Math.max(0, rows.findIndex((r) => r.includes(page)));
  const single = view.scroll === "single";
  const pageLabel = (r: number) => (rows[r] ?? [0]).map((n) => n + 1).join("–");

  // How wide the pages are at 100%: the width of a reading column when they
  // scroll, or whatever fits the whole row on screen when one row shows.
  let base = view.spread === "one" ? 960 : 1600;
  if (single && box.w > 0) {
    const shown = rows[row] ?? [0];
    const lone = shown.length === 1 && view.spread !== "one";
    const across = shown.reduce((sum, n) => sum + (aspectOf(n) ?? A4), 0) * (lone ? 2 : 1);
    base = Math.min(box.w, box.h * across + GAP * (lone ? 1 : shown.length - 1));
  }

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const baseRef = useRef(base);
  baseRef.current = base;
  const singleRef = useRef(single);
  singleRef.current = single;
  /** Zoom to `next` by the point (x, y) on screen, animated. Set up in the effect below. */
  const zoomTo = useRef<(next: number, x?: number, y?: number) => void>(() => {});
  /** Back to fit, at once. */
  const reset = useRef<() => void>(() => {});

  /** Show row `r`: the only one, one at a time; scrolled to the top, continuous. */
  const goTo = (r: number) => {
    const to = Math.min(rows.length - 1, Math.max(0, r));
    if (single) return setPage(rows[to][0]);
    const el = content.current?.querySelector<HTMLElement>(`[data-row="${to}"]`);
    const sc = scroller.current;
    if (el && sc) sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - GAP;
  };
  const goRef = useRef(goTo);
  goRef.current = goTo;
  const rowRef = useRef(row);
  rowRef.current = row;

  const setView = (next: View) => {
    setViewState(next);
    try {
      window.localStorage.setItem(VIEW_KEY, JSON.stringify(next));
    } catch {
      /* private mode: remembered for this visit only */
    }
  };

  // The saved view, once in the browser (the server cannot know it).
  useEffect(() => setViewState(readView()), []);

  // A new view, or one at a time a new row: back to fit, on the same page.
  useLayoutEffect(() => {
    reset.current();
    if (!single) goRef.current(rowRef.current);
  }, [view.scroll, view.spread, single ? row : -1]);

  // The scroller's inside, for fitting one row to it.
  useLayoutEffect(() => {
    const sc = scroller.current!;
    const measure = () => {
      const cs = getComputedStyle(sc);
      setBox({
        w: sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
        h: sc.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(sc);
    return () => ro.disconnect();
  }, []);

  // The scrubber follows the scroll (continuous) or the row (one at a time).
  const placeThumb = (f: number) => {
    const t = track.current;
    const th = thumb.current;
    if (t && th) th.style.transform = `translateY(${Math.min(1, Math.max(0, f)) * (t.clientHeight - th.offsetHeight)}px)`;
  };
  useLayoutEffect(() => {
    if (single) placeThumb(rows.length > 1 ? row / (rows.length - 1) : 0);
  });
  useEffect(() => {
    if (single) return;
    const sc = scroller.current!;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const max = sc.scrollHeight - sc.clientHeight;
        const f = max > 0 ? sc.scrollTop / max : 0;
        placeThumb(f);
        // The row on screen: the last whose top is above 40% of the way down.
        const line = sc.getBoundingClientRect().top + sc.clientHeight * 0.4;
        const els = content.current!.querySelectorAll<HTMLElement>("[data-row]");
        let r = 0;
        for (let i = 0; i < els.length && els[i].getBoundingClientRect().top <= line; i++) r = i;
        if (f > 0.995) r = els.length - 1;
        setPage(rows[r]?.[0] ?? 0);
      });
    };
    onScroll();
    sc.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sc.removeEventListener("scroll", onScroll);
    };
  }, [single, rows]);

  // Dragging the scrubber: anywhere on its track, the thumb follows the finger.
  const scrub = (e: React.PointerEvent) => {
    const t = track.current!;
    const th = thumb.current!;
    const rect = t.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientY - rect.top - th.offsetHeight / 2) / Math.max(1, rect.height - th.offsetHeight)));
    if (single) {
      placeThumb(f);
      setPage(rows[Math.round(f * (rows.length - 1))][0]);
    } else {
      const sc = scroller.current!;
      sc.scrollTop = f * (sc.scrollHeight - sc.clientHeight);
    }
  };

  // The View menu closes on a tap outside it.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(e.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  useEffect(() => {
    const box = scroller.current!;
    const pages = content.current!;
    const prior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.focus();

    let current = 1;
    const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    const padding = () => {
      const cs = getComputedStyle(box);
      return { l: parseFloat(cs.paddingLeft), r: parseFloat(cs.paddingRight), t: parseFloat(cs.paddingTop), b: parseFloat(cs.paddingBottom) };
    };

    // One gesture: the point on the pages it is anchored on (px from their
    // corner, at the zoom it started from), where on screen that was, and
    // where the anchor is now.
    type Gesture = { cx: number; cy: number; x0: number; y0: number; x: number; y: number; scale: number };

    let settleTimer = 0;
    let pending: { g: Gesture; scale: number } | null = null;

    const begin = (x: number, y: number): Gesture => {
      finish();
      const r = pages.getBoundingClientRect();
      return { cx: x - r.left, cy: y - r.top, x0: x, y0: y, x, y, scale: 1 };
    };

    /**
     * How far the pages' corner moves for `scale`. Back at fit, across to the
     * middle, and down to the middle too if they fit the screen's height;
     * otherwise held on the anchor, as continuous pages are.
     */
    const offset = (g: Gesture, scale: number) => {
      if (current * scale <= MIN_ZOOM + 1e-6) {
        const sr = box.getBoundingClientRect();
        const p = padding();
        // Where the pages sit now, without the transform (the scroller is their offset parent).
        const left = sr.left + box.clientLeft + pages.offsetLeft - box.scrollLeft;
        const top = sr.top + box.clientTop + pages.offsetTop - box.scrollTop;
        const room = { w: box.clientWidth - p.l - p.r, h: box.clientHeight - p.t - p.b };
        const tall = pages.offsetHeight * scale > room.h;
        return {
          dx: sr.left + box.clientLeft + p.l + Math.max(0, (room.w - pages.offsetWidth * scale) / 2) - left,
          dy: tall ? g.cy * (1 - scale) + (g.y - g.y0) : sr.top + box.clientTop + p.t + (room.h - pages.offsetHeight * scale) / 2 - top,
        };
      }
      return { dx: g.cx * (1 - scale) + (g.x - g.x0), dy: g.cy * (1 - scale) + (g.y - g.y0) };
    };

    const show = (g: Gesture, scale: number, animate: boolean) => {
      const { dx, dy } = offset(g, scale);
      pages.style.transition = animate ? "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)" : "none";
      pages.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
    };

    /** Make the zoom real: lay out at the new width, then scroll so the anchor stays put. One frame, no paint between. */
    const commit = (g: Gesture, scale: number) => {
      const z1 = clampZoom(current * scale);
      const real = z1 / current;
      current = z1;
      pages.style.transition = "none";
      pages.style.transform = "";
      pages.style.width = `${z1 * 100}%`;
      pages.style.maxWidth = `${z1 * baseRef.current}px`;
      // The new layout, read before anything is painted. Pages that fit are
      // centred by their margins and this scroll comes to nothing.
      const r = pages.getBoundingClientRect();
      box.scrollLeft = z1 <= MIN_ZOOM + 1e-6 ? 0 : box.scrollLeft + r.left + g.cx * real - g.x;
      box.scrollTop += r.top + g.cy * real - g.y;
      setZoom(z1);
    };

    function finish() {
      window.clearTimeout(settleTimer);
      if (pending) commit(pending.g, pending.scale);
      pending = null;
    }

    /** Spring to `scale` (held to the limits), then make it real. */
    const settle = (g: Gesture, scale: number) => {
      const target = clampZoom(current * scale) / current;
      show(g, target, true);
      pending = { g, scale: target };
      settleTimer = window.setTimeout(finish, 230);
    };

    zoomTo.current = (next, x, y) => {
      const r = box.getBoundingClientRect();
      const g = begin(x ?? r.left + r.width / 2, y ?? r.top + r.height / 2);
      settle(g, next / current);
    };

    reset.current = () => {
      window.clearTimeout(settleTimer);
      pending = null;
      current = 1;
      pages.style.transition = "none";
      pages.style.transform = "";
      pages.style.width = "100%";
      pages.style.maxWidth = `${baseRef.current}px`;
      box.scrollLeft = 0;
      if (singleRef.current) box.scrollTop = 0;
      setZoom(1);
    };

    /** Past a limit a pinch gives a little, not freely. */
    const resist = (raw: number) => {
      const lo = MIN_ZOOM / current;
      const hi = MAX_ZOOM / current;
      if (raw < lo) return lo * Math.pow(raw / lo, 0.3);
      if (raw > hi) return hi * Math.pow(raw / hi, 0.3);
      return raw;
    };

    // Touch: two fingers pinch and pan; one finger tapped twice toggles, and
    // one at a time, at fit, swiped sideways turns the page.
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const middle = (t: TouchList) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2] as const;
    let pinch: Gesture | null = null;
    let startSpread = 1;
    let tap: { x: number; y: number; lx: number; ly: number; at: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        tap = null;
        const [x, y] = middle(e.touches);
        pinch = begin(x, y);
        startSpread = spread(e.touches) || 1;
      } else if (e.touches.length === 1) {
        const { clientX: x, clientY: y } = e.touches[0];
        tap = { x, y, lx: x, ly: y, at: Date.now(), moved: false };
      }
    };
    const onMove = (e: TouchEvent) => {
      if (tap && e.touches.length === 1) {
        tap.lx = e.touches[0].clientX;
        tap.ly = e.touches[0].clientY;
        if (Math.hypot(tap.lx - tap.x, tap.ly - tap.y) > 10) tap.moved = true;
      }
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const [x, y] = middle(e.touches);
      pinch.x = x;
      pinch.y = y;
      pinch.scale = resist(spread(e.touches) / startSpread);
      show(pinch, pinch.scale, false);
    };
    const onEnd = (e: TouchEvent) => {
      if (pinch && e.touches.length < 2) {
        const g = pinch;
        pinch = null;
        const wanted = current * g.scale;
        // Out of bounds, or nearly back at fit: spring. Otherwise it stays exactly where the fingers left it.
        if (wanted < MIN_ZOOM * 1.05 || wanted > MAX_ZOOM) settle(g, g.scale);
        else commit(g, g.scale);
        return;
      }
      if (tap && e.touches.length === 0 && tap.moved) {
        const dx = tap.lx - tap.x;
        if (singleRef.current && current <= MIN_ZOOM + 1e-6 && Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(tap.ly - tap.y)) {
          goRef.current(rowRef.current + (dx < 0 ? 1 : -1));
        }
      } else if (tap && e.touches.length === 0 && Date.now() - tap.at < 300) {
        const now = Date.now();
        if (lastTap && now - lastTap.at < 320 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 40) {
          e.preventDefault(); // no mouse events after it, so no second zoom from dblclick
          zoomTo.current(current > 1.2 ? 1 : 2.5, tap.x, tap.y);
          lastTap = null;
        } else lastTap = { x: tap.x, y: tap.y, at: now };
      }
      tap = null;
    };

    // Ctrl and the wheel, or a trackpad pinch: shown at once, made real when it stops.
    let wheel: Gesture | null = null;
    let wheelTimer = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      wheel ??= begin(e.clientX, e.clientY);
      wheel.scale = Math.min(MAX_ZOOM / current, Math.max(MIN_ZOOM / current, wheel.scale * Math.exp(-e.deltaY / 150)));
      show(wheel, wheel.scale, false);
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => {
        const g = wheel!;
        wheel = null;
        commit(g, g.scale);
      }, 140);
    };
    const onDouble = (e: MouseEvent) => zoomTo.current(current > 1.2 ? 1 : 2.5, e.clientX, e.clientY);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      // One at a time the keys turn pages; continuous, the browser scrolls with them.
      if (!singleRef.current || current > MIN_ZOOM + 1e-6) return;
      if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) goRef.current(rowRef.current + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) goRef.current(rowRef.current - 1);
      else return;
      e.preventDefault();
    };

    box.addEventListener("touchstart", onStart, { passive: true });
    box.addEventListener("touchmove", onMove, { passive: false });
    box.addEventListener("touchend", onEnd, { passive: false });
    box.addEventListener("touchcancel", onEnd, { passive: false });
    box.addEventListener("wheel", onWheel, { passive: false });
    box.addEventListener("dblclick", onDouble);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(settleTimer);
      window.clearTimeout(wheelTimer);
      document.body.style.overflow = prior;
      box.removeEventListener("touchstart", onStart);
      box.removeEventListener("touchmove", onMove);
      box.removeEventListener("touchend", onEnd);
      box.removeEventListener("touchcancel", onEnd);
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("dblclick", onDouble);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const many = rows.length > 1;
  const choice = (name: string, label: string, checked: boolean, pick: () => void) => (
    <label className="flex cursor-pointer items-center gap-2 py-1">
      <input type="radio" name={name} checked={checked} onChange={pick} />
      {label}
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, full screen`} className="fixed inset-0 z-50 flex flex-col bg-paper text-gray-900">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-side px-2 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-sm">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Back to the details">‹ Back</button>
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {arrows}
        {count > 1 ? (
          <span className="flex items-center gap-1">
            <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={row === 0} onClick={() => goTo(row - 1)} aria-label="Previous page">‹</button>
            <span className="min-w-14 px-1 text-center font-mono" aria-live="polite">{pageLabel(row)}/{count}</span>
            <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={row === rows.length - 1} onClick={() => goTo(row + 1)} aria-label="Next page">›</button>
          </span>
        ) : null}
        <span className="flex items-center gap-1">
          <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo.current(zoom / 1.5)} aria-label="Zoom out">−</button>
          <button type="button" className="btn btn-secondary btn-sm min-w-12 font-mono" onClick={() => zoomTo.current(1)} aria-label="Fit to the screen">{Math.round(zoom * 100)}%</button>
          <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo.current(zoom * 1.5)} aria-label="Zoom in">+</button>
        </span>
        {count > 1 ? (
          <details ref={menu} className="relative">
            <summary className="btn btn-secondary btn-sm list-none [&::-webkit-details-marker]:hidden">View</summary>
            <div className="absolute right-0 top-full z-10 mt-1 w-60 rounded-lg border border-gray-200 bg-paper p-3 shadow-lg">
              <fieldset>
                <legend className="mb-1 font-medium">Scrolling</legend>
                {choice("scroll", "Continuous", !single, () => setView({ ...view, scroll: "continuous" }))}
                {choice("scroll", "One page at a time", single, () => setView({ ...view, scroll: "single" }))}
              </fieldset>
              <fieldset className="mt-3">
                <legend className="mb-1 font-medium">Pages</legend>
                {choice("spread", "Single page", view.spread === "one", () => setView({ ...view, spread: "one" }))}
                {choice("spread", "Two pages", view.spread === "two", () => setView({ ...view, spread: "two" }))}
                {choice("spread", "Two pages, cover alone", view.spread === "cover", () => setView({ ...view, spread: "cover" }))}
              </fieldset>
            </div>
          </details>
        ) : null}
        <a className="btn btn-secondary btn-sm no-underline" href={`/file/${file.id}`}>Download</a>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={scroller}
          tabIndex={-1}
          className={`relative flex flex-1 overflow-auto overscroll-contain bg-black p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] outline-none [touch-action:pan-x_pan-y] ${many ? "pr-7" : ""}`}
        >
          {/* `m-auto` centres the pages until they outgrow the screen. Sized by React at rest; a gesture sizes it directly. */}
          <div ref={content} className="m-auto shrink-0 origin-top-left will-change-transform" style={{ width: `${zoom * 100}%`, maxWidth: `${zoom * base}px` }}>
            <Pages
              file={file}
              title={title}
              at={at}
              rows={single ? [rows[row] ?? [0]] : rows}
              first={single ? row : 0}
              spread={view.spread}
              aspectOf={aspectOf}
              onAspect={onAspect}
            />
          </div>
        </div>
        {many ? (
          // The scrubber: drag down the right edge to fly through the pages.
          <div
            ref={track}
            role="slider"
            aria-label="Page"
            aria-valuemin={1}
            aria-valuemax={rows.length}
            aria-valuenow={row + 1}
            aria-valuetext={`Page ${pageLabel(row)} of ${count}`}
            tabIndex={0}
            className="absolute bottom-[calc(0.5rem+env(safe-area-inset-bottom))] right-0 top-2 w-7 touch-none select-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setScrubbing(true);
              scrub(e);
            }}
            onPointerMove={(e) => scrubbing && scrub(e)}
            onPointerUp={() => setScrubbing(false)}
            onPointerCancel={() => setScrubbing(false)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowRight") goTo(row + 1);
              else if (e.key === "ArrowUp" || e.key === "ArrowLeft") goTo(row - 1);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <div className="absolute inset-y-0 right-3 w-px bg-white/25" />
            <div ref={thumb} className="absolute right-1 top-0 h-12 w-4 rounded-full bg-white/80 shadow">
              {scrubbing ? (
                <span className="absolute right-6 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 font-mono text-sm text-white shadow-lg">
                  Page {pageLabel(row)} of {count}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
