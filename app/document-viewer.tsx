import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";

type File = { id: string; pageNo: number; mime: string };

/** The hash that means "the document is open full screen". A history entry, so Back closes it. */
const OPEN = "#document";
const MIN_ZOOM = 1;
const MAX_ZOOM = 5;

/**
 * The pages themselves, beside what they say on the record page. A PDF is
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
          <PageStack key={file.id} file={file} title={title} at={at} />
        </div>
      </div>

      {open ? <FullScreen file={file} title={title} at={at} arrows={fileArrows} onClose={close} /> : null}
    </section>
  );
}

/**
 * Every page of one file, stacked. The next page is asked for once the last
 * has loaded, and a 404 means that was the end; an image file is one page.
 */
function PageStack({ file, title, at }: { file: File; title: string; at: number }) {
  const isPdf = file.mime === "application/pdf";
  const [shown, setShown] = useState(1);
  const [ended, setEnded] = useState(false);

  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: isPdf ? shown : 1 }, (_, n) => (
        <img
          key={n}
          src={`/file/${file.id}?view&page=${n}`}
          alt={`${title}, ${isPdf ? `page ${n + 1}` : `file ${at + 1}`}`}
          draggable={false}
          className="block h-auto w-full select-none bg-white shadow-sm"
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
  );
}

/**
 * The whole screen, with the pages in a scroller that zooms. The browser
 * scrolls and flings as it always does; only the zoom is ours.
 *
 * Smooth because a gesture never re-lays the page out while it runs: the pages
 * are scaled with a CSS transform anchored on the point between the fingers,
 * so that point stays under them, and moving both fingers pans. When the
 * fingers lift, the zoom is made real: the pages are laid out at the new width
 * and the scroll moved so nothing on screen shifts. Pinching past the limits
 * gives a little and springs back. Two fingers pinch, a double tap toggles,
 * Ctrl and the wheel (or a trackpad pinch) zoom on a desktop, − / + step.
 */
function FullScreen({ file, title, at, arrows, onClose }: { file: File; title: string; at: number; arrows: React.ReactNode; onClose: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  /** Zoom to `next` by the point (x, y) on screen, animated. Set up in the effect below. */
  const zoomTo = useRef<(next: number, x?: number, y?: number) => void>(() => {});

  useEffect(() => {
    const box = scroller.current!;
    const pages = content.current!;
    const prior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.focus();

    const PAD = 8; // p-2
    let current = 1;
    const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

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

    /** How far the pages' corner moves for `scale`. Back at fit, to exactly where the fitted page will sit. */
    const offset = (g: Gesture, scale: number) => {
      if (current * scale <= MIN_ZOOM + 1e-6) {
        const sr = box.getBoundingClientRect();
        const r = pages.getBoundingClientRect();
        return {
          dx: sr.left + PAD + Math.max(0, (box.clientWidth - 2 * PAD - r.width * scale) / 2) - r.left,
          dy: sr.top + PAD - r.top,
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
      pages.style.maxWidth = `${z1 * 60}rem`;
      if (z1 <= MIN_ZOOM + 1e-6) {
        box.scrollLeft = 0;
        box.scrollTop = 0;
      } else {
        const r = pages.getBoundingClientRect(); // the new layout, read before anything is painted
        box.scrollLeft += r.left + g.cx * real - g.x;
        box.scrollTop += r.top + g.cy * real - g.y;
      }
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

    /** Past a limit a pinch gives a little, not freely. */
    const resist = (raw: number) => {
      const lo = MIN_ZOOM / current;
      const hi = MAX_ZOOM / current;
      if (raw < lo) return lo * Math.pow(raw / lo, 0.3);
      if (raw > hi) return hi * Math.pow(raw / hi, 0.3);
      return raw;
    };

    // Touch: two fingers pinch and pan; one finger tapped twice toggles.
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const middle = (t: TouchList) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2] as const;
    let pinch: Gesture | null = null;
    let startSpread = 1;
    let tap: { x: number; y: number; at: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        tap = null;
        const [x, y] = middle(e.touches);
        pinch = begin(x, y);
        startSpread = spread(e.touches) || 1;
      } else if (e.touches.length === 1) {
        tap = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now(), moved: false };
      }
    };
    const onMove = (e: TouchEvent) => {
      if (tap && e.touches.length === 1 && Math.hypot(e.touches[0].clientX - tap.x, e.touches[0].clientY - tap.y) > 10) tap.moved = true;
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
      if (tap && e.touches.length === 0 && !tap.moved && Date.now() - tap.at < 300) {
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

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, full screen`} className="fixed inset-0 z-50 flex flex-col bg-paper text-gray-900">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-side px-2 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-sm">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Back to the details">‹ Back</button>
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {arrows}
        <span className="flex items-center gap-1">
          <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo.current(zoom / 1.5)} aria-label="Zoom out">−</button>
          <button type="button" className="btn btn-secondary btn-sm min-w-12 font-mono" onClick={() => zoomTo.current(1)} aria-label="Fit to the screen">{Math.round(zoom * 100)}%</button>
          <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo.current(zoom * 1.5)} aria-label="Zoom in">+</button>
        </span>
        <a className="btn btn-secondary btn-sm no-underline" href={`/file/${file.id}`}>Download</a>
      </div>
      <div
        ref={scroller}
        tabIndex={-1}
        className="flex-1 overflow-auto overscroll-contain bg-black p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] outline-none [touch-action:pan-x_pan-y]"
      >
        {/* Sized here once; after that the zoom sizes it directly, so a gesture never waits on React. */}
        <div ref={content} className="mx-auto origin-top-left will-change-transform" style={{ width: "100%", maxWidth: "60rem" }}>
          <PageStack key={file.id} file={file} title={title} at={at} />
        </div>
      </div>
    </div>
  );
}
