import { useEffect, useRef, useState } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useFetchers,
  useNavigation,
  useSubmit,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";
import { auth } from "./auth.server";
import { answer, isOpen, markOpen, otherTabOpen } from "./open-marker";
import { getSignedInUser, withVault } from "./session.server";
import { readSettings } from "./settings.server";
import { SignedOut } from "./signed-out";

/**
 * Only what auto-lock needs: how long, and only for somebody signed in.
 * A signed-out page (sign-in, set-password) gets nothing and no timer.
 */
export async function loader({ request }: Route.LoaderArgs) {
  if (!(await getSignedInUser(request))) return { autoLockMinutes: null, signedInAt: null };
  const settings = await withVault(request, (db) => readSettings(db));
  // When this session began: lets the page tell a sign-in that just happened
  // from an old session found on reopening the app (`AutoLock`).
  const session = await auth.api.getSession({ headers: request.headers });
  return {
    autoLockMinutes: settings?.autoLockMinutes ?? null,
    signedInAt: session?.session.createdAt ? new Date(session.session.createdAt).getTime() : null,
  };
}

/** How long the vault may go unseen (app closed, phone locked, another app in front) before it locks. */
const AWAY_SECONDS = 60;
/** A session younger than this, met with no sign of life, is a sign-in that just happened. */
const FRESH_SECONDS = 120;
const ALIVE_KEY = "safehouse-alive";
const LOST_KEY = "safehouse-connection-lost";

/** localStorage, or nothing at all where the browser refuses it. */
const store = {
  get: (key: string) => {
    try {
      return Number(window.localStorage.getItem(key) ?? 0);
    } catch {
      return 0;
    }
  },
  set: (key: string, value: number | null) => {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, String(value));
    } catch {
      /* private mode: the idle lock still works */
    }
  },
};

/**
 * Auto-lock (D36, D48). Signs out, the same POST as the sign-out button:
 *
 * - **idle**: nobody has touched the page for the household's interval;
 * - **away**: the vault has not been on screen for a minute, which is what
 *   closing the app, locking the phone or switching apps looks like. Every
 *   open page writes a heartbeat to localStorage while it is visible; a page
 *   that opens or comes back to a stale one signs out, unless its session is
 *   one that just began (a sign-in, not a return);
 * - **connection lost**: the moment the device goes offline the page is
 *   covered, and it signs out as soon as it can reach the vault again;
 * - **closed** (D49): the app or the browser was closed since the sign-in.
 *   The sign-in page marks its window in sessionStorage, which closing wipes;
 *   a page that opens without the mark asks the vault's other tabs, and with
 *   none to answer (a new tab of an open vault copies the mark) it signs out.
 *
 * ponytail: enforced by the page. The server's own session lifetime is the
 * backstop; a stolen cookie is not stopped by any of this.
 */
function AutoLock({ minutes, signedInAt }: { minutes: number | null; signedInAt: number | null }) {
  const submit = useSubmit();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let done = false;
    const lock = () => {
      if (done) return;
      done = true;
      store.set(ALIVE_KEY, null);
      store.set(LOST_KEY, null);
      submit(null, { method: "post", action: "/sign-out" });
    };

    const now = () => Date.now();
    const fresh = signedInAt !== null && now() - signedInAt < FRESH_SECONDS * 1000;
    const stale = () => now() - store.get(ALIVE_KEY) > AWAY_SECONDS * 1000;
    // Lost before this session began means an older session; this one is new.
    const lost = store.get(LOST_KEY);
    if (lost && signedInAt !== null && lost > signedInAt) return lock();
    if (stale() && !fresh) return lock();
    if (isOpen()) answer();
    else void otherTabOpen().then((other) => (other ? markOpen() : lock()));
    if (!navigator.onLine) setOffline(true);

    const beat = () => {
      if (document.visibilityState === "visible") store.set(ALIVE_KEY, now());
    };
    beat();

    // Idle: no touch for the household's interval.
    let last = now();
    const touch = () => (last = now());
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));

    const tick = window.setInterval(() => {
      if (minutes && now() - last >= minutes * 60_000) return lock();
      beat();
    }, 10_000);

    // Away: a page frozen in the background comes back to a stale heartbeat.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (stale()) lock();
      else beat();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && stale()) lock();
    };
    const onOffline = () => {
      store.set(LOST_KEY, now());
      setOffline(true);
    };
    const onOnline = () => {
      if (store.get(LOST_KEY)) lock();
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(tick);
      events.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [minutes, signedInAt, submit]);

  if (!offline) return null;
  // Nothing of the vault stays on screen while it cannot be reached.
  return (
    <div role="alert" className="fixed inset-0 z-[100] grid place-items-center bg-paper p-6 text-center">
      <div className="flex max-w-xs flex-col items-center gap-3">
        <img src="/icons/icon-192.png" alt="" className="size-16" />
        <p className="text-lg font-semibold">Connection lost</p>
        <p className="text-sm text-gray-500">The vault locked itself. Sign in again once this device is back online.</p>
      </div>
    </div>
  );
}

/**
 * While the vault is waiting on the server, a honey line runs along the top of
 * the page, and the button that was pressed says it is busy. The rule waits
 * 150ms before it shows (app.css), so a quick page never flickers. One place
 * for every form: whichever button submitted is marked `aria-busy` while the
 * router and every fetcher are idle again.
 */
function Waiting() {
  const navigation = useNavigation();
  const fetchers = useFetchers();
  const idle = navigation.state === "idle" && fetchers.every((f) => f.state === "idle");
  // The last button that submitted. Marked only once the router is actually
  // busy, so a submit that never reaches the server leaves nothing stuck.
  const pressed = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onSubmit = (event: SubmitEvent) => (pressed.current = event.submitter);
    document.addEventListener("submit", onSubmit);
    return () => document.removeEventListener("submit", onSubmit);
  }, []);
  useEffect(() => {
    const button = pressed.current;
    if (!button) return;
    if (idle) {
      button.removeAttribute("aria-busy");
      pressed.current = null;
    } else button.setAttribute("aria-busy", "true");
  }, [idle]);

  return <div aria-hidden className="loading-rule" data-busy={idle ? undefined : ""} />;
}

export const links: Route.LinksFunction = () => [
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
  // Installed to a home screen (an app of its own, with a splash screen made
  // from these): public/manifest.webmanifest.
  { rel: "manifest", href: "/manifest.webmanifest" },
  { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
];

// Fonts are not loaded from a third party. A private vault should not tell
// anyone else's server which pages the household is opening.


export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        {/* No maximum-scale: pinching to zoom is never taken away. */}
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#0f1013" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black" />
        <meta name="apple-mobile-web-app-title" content="SafeHouse" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

/**
 * The offline page's worker (public/sw.js), in a built vault only: the dev
 * server's modules must never be served from a stale worker. It caches no
 * vault response, ever.
 */
function useOfflinePage() {
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
}

export default function App({ loaderData }: Route.ComponentProps) {
  useOfflinePage();
  return (
    <>
      <Waiting />
      {loaderData.signedInAt !== null ? <AutoLock minutes={loaderData.autoLockMinutes} signedInAt={loaderData.signedInAt} /> : null}
      <Outlet />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <SignedOut title={message} wide={Boolean(stack)}>
      <p className="-mt-4 text-sm text-gray-600">{details}</p>
      {stack && (
        <pre className="w-full overflow-x-auto border-t border-gray-200 pt-4 font-mono text-xs">
          <code>{stack}</code>
        </pre>
      )}
    </SignedOut>
  );
}
