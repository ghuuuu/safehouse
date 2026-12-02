import { useEffect, useRef } from "react";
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
import { getSignedInUser, withVault } from "./session.server";
import { readSettings } from "./settings.server";
import { SignedOut } from "./signed-out";

/**
 * Only what auto-lock needs: how long, and only for somebody signed in.
 * A signed-out page (sign-in, set-password) gets nothing and no timer.
 */
export async function loader({ request }: Route.LoaderArgs) {
  if (!(await getSignedInUser(request))) return { autoLockMinutes: null };
  const settings = await withVault(request, (db) => readSettings(db));
  return { autoLockMinutes: settings?.autoLockMinutes ?? null };
}

/**
 * Auto-lock (D36): a page nobody has touched for the household's interval
 * signs itself out, the same POST as the sign-out button.
 *
 * ponytail: enforced by the page, so a closed laptop with the tab asleep locks
 * when it wakes, not on the minute. The server's own session lifetime is the
 * backstop; enforcing idleness there needs a session touch on every request.
 */
function AutoLock({ minutes }: { minutes: number }) {
  const submit = useSubmit();

  useEffect(() => {
    const limit = minutes * 60_000;
    let last = Date.now();
    const touch = () => (last = Date.now());
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));

    const check = window.setInterval(() => {
      if (Date.now() - last >= limit) {
        window.clearInterval(check);
        submit(null, { method: "post", action: "/sign-out" });
      }
    }, 15_000);

    return () => {
      window.clearInterval(check);
      events.forEach((e) => window.removeEventListener(e, touch));
    };
  }, [minutes, submit]);

  return null;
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
      {loaderData.autoLockMinutes ? <AutoLock minutes={loaderData.autoLockMinutes} /> : null}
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
