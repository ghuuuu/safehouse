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
 * The whole screen, with the pages in a scroller that zooms. The
 * browser scrolls and flings as it always does; only the zoom is ours:
 * two fingers pinch (touch), Ctrl and the wheel or a trackpad pinch (desktop),
 * a double tap or double click toggles, and − / + step. Zooming widens the
 * pages and moves the scroll so the point under the fingers stays put.
 */
function FullScreen({ file, title, at, arrows, onClose }: { file: File; title: string; at: number; arrows: React.ReactNode; onClose: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  /** Zoom to `next`, keeping the content under (x, y) — scroller coordinates — where it is. */
  const zoomAt = (next: number, x?: number, y?: number) => {
    const el = scroller.current;
    if (!el) return;
    const z0 = zoomRef.current;
    const z1 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    if (z1 === z0) return;
    const px = x ?? el.clientWidth / 2;
    const py = y ?? el.clientHeight / 2;
    const cx = el.scrollLeft + px;
    const cy = el.scrollTop + py;
    zoomRef.current = z1;
    setZoom(z1);
    // After the width has changed: the same content point, under the same spot.
    requestAnimationFrame(() => {
      el.scrollLeft = cx * (z1 / z0) - px;
      el.scrollTop = cy * (z1 / z0) - py;
    });
  };

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const prior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    el.focus();

    let pinch: { distance: number; zoom: number } | null = null;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const middle = (t: TouchList) => {
      const r = el.getBoundingClientRect();
      return [(t[0].clientX + t[1].clientX) / 2 - r.left, (t[0].clientY + t[1].clientY) / 2 - r.top] as const;
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) pinch = { distance: spread(e.touches), zoom: zoomRef.current };
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const [x, y] = middle(e.touches);
      zoomAt(pinch.zoom * (spread(e.touches) / pinch.distance), x, y);
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(zoomRef.current * Math.exp(-e.deltaY / 200), e.clientX - r.left, e.clientY - r.top);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prior;
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, []); // zoomAt and onClose are read through refs

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, full screen`} className="fixed inset-0 z-50 flex flex-col bg-paper text-gray-900">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-side px-2 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-sm">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Back to the details">‹ Back</button>
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {arrows}
        <span className="flex items-center gap-1">
          <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={zoom <= MIN_ZOOM} onClick={() => zoomAt(zoom / 1.5)} aria-label="Zoom out">−</button>
          <button type="button" className="btn btn-secondary btn-sm min-w-12 font-mono" onClick={() => zoomAt(1)} aria-label="Fit to the screen">{Math.round(zoom * 100)}%</button>
          <button type="button" className="btn btn-secondary btn-sm min-w-10" disabled={zoom >= MAX_ZOOM} onClick={() => zoomAt(zoom * 1.5)} aria-label="Zoom in">+</button>
        </span>
        <a className="btn btn-secondary btn-sm no-underline" href={`/file/${file.id}`}>Download</a>
      </div>
      <div
        ref={scroller}
        tabIndex={-1}
        className="flex-1 overflow-auto overscroll-contain bg-black p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] outline-none [touch-action:pan-x_pan-y]"
        onDoubleClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          zoomAt(zoomRef.current > 1.2 ? 1 : 2.5, e.clientX - r.left, e.clientY - r.top);
        }}
      >
        <div className="mx-auto" style={{ width: `${zoom * 100}%`, maxWidth: `${zoom * 60}rem` }}>
          <PageStack key={file.id} file={file} title={title} at={at} />
        </div>
      </div>
    </div>
  );
}
