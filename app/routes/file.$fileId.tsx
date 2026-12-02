import type { Route } from "./+types/file.$fileId";
import {
  contentDisposition,
  downloadName,
  findFile,
  readFileContents,
} from "../download.server";
import { ACTIONS, record } from "../activity.server";
import { withVault } from "../session.server";
import { requireStepUp } from "../stepup.server";
import { pageForViewing, pageShapes } from "../pdf-pages.server";

/**
 * How this surface enforces access.
 *
 * Three gates, in this order, and the order is the point.
 *
 * 1. `withVault` turns the cookie into a named transaction. No cookie, no
 *    transaction, and the request is a redirect before anything else runs.
 * 2. `requireStepUp` demands a password check inside the last few minutes
 *    (D4) before a download. It throws a redirect, so a loader that ignored
 *    the result would still not reach the bytes. Viewing (`?view`) skips it.
 * 3. The row is read inside that transaction, so `document_files_read` decides
 *    whether it exists. A file this person may not see produces no row, and
 *    this route cannot tell that from a file that was never there — which is
 *    the correct amount for it to know. Both answer 404.
 *
 * Only then is anything decrypted. There is no path through this file where
 * bytes are read from disk before all three have been satisfied.
 *
 * Deliberately not reachable while viewing as somebody else: the viewed
 * transaction is read-only and this route uses `withVault`, so an admin
 * borrowing eyes sees the list that person sees and downloads as themselves or
 * not at all.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  return withVault(request, async (db, user) => {
    // `?view` is the record page's viewer. Viewing needs no second password,
    // the owner's call (2026-12-02); downloading the file still does (D4).
    const url = new URL(request.url);
    const viewing = url.searchParams.has("view");
    const pageNo = Number(url.searchParams.get("page") ?? 0);
    if (!viewing) await requireStepUp(request, user);
    if (!Number.isInteger(pageNo) || pageNo < 0) throw new Response("No such page.", { status: 404 });

    const row = await findFile(db, params.fileId);

    if (!row) {
      throw new Response("No such file.", { status: 404 });
    }

    // Inside the same transaction as the read, and before the bytes exist as
    // a response. If this write fails the download fails with it, which is the
    // only way "every download is recorded" is true rather than aspirational.
    // A view is logged once, on its first page, not once per page turned.
    // `?view&count` only asks how many pages and their shapes; the first page drawn logs the view.
    const counting = viewing && url.searchParams.has("count");
    if (!viewing || (pageNo === 0 && !counting)) {
      await record(db, {
        action: viewing ? ACTIONS.documentViewed : ACTIONS.documentDownloaded,
        subjectType: "document_file",
        subjectId: row.id,
      });
    }

    let bytes = await readFileContents(row);
    let mime = row.mime;
    if (counting) {
      const shapes = await pageShapes(bytes, mime);
      return Response.json({ pages: shapes.length, shapes }, { headers: { "cache-control": "private, no-store, max-age=0" } });
    }
    if (viewing && mime === "application/pdf") {
      // Drawn as a picture here, page by page, so a phone shows it too.
      const page = await pageForViewing(bytes, pageNo);
      if (!page) throw new Response("No such page.", { status: 404 });
      [bytes, mime] = [page, "image/jpeg"];
    } else if (viewing && pageNo > 0) {
      throw new Response("No such page.", { status: 404 });
    }

    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": mime,
        "content-length": String(bytes.length),
        // `attachment` unless viewed on the record page, the owner's call
        // (2026-12-02): the browser's own viewer, never cached (no-store).
        "content-disposition": viewing ? "inline" : contentDisposition(downloadName(row)),
        // Framed only by this vault's own pages.
        "content-security-policy": "frame-ancestors 'self'",
        // The vault's whole job is to be the only copy that matters.
        "cache-control": "private, no-store, max-age=0",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    });
  });
}
