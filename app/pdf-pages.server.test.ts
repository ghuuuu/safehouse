/**
 * A PDF's pages drawn as pictures for the reader (D27). Every PDF here is made
 * by the test.
 */

import { PDFDocument } from "@cantoo/pdf-lib";
import sharp from "sharp";
import { describe, expect, test } from "vitest";

import { MAX_PAGES, pageForViewing, pageShapes, pagesAsImages } from "./pdf-pages.server";

async function pdfOf(sizes: [number, number][]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (const size of sizes) pdf.addPage(size);
  return Buffer.from(await pdf.save());
}

describe("a PDF as pictures", () => {
  test("an A4 page comes out at 300 dpi, A4 in pixels", async () => {
    const [page] = await pagesAsImages(await pdfOf([[595.28, 841.89]]));
    const meta = await sharp(page.png).metadata();
    expect(page.dpi).toBe(300);
    // PDFium measures a page in whole points, so A4 comes out a few pixels short.
    expect(Math.abs(meta.width! - 2480)).toBeLessThanOrEqual(5);
    expect(Math.abs(meta.height! - 3508)).toBeLessThanOrEqual(5);
  });

  test("one page can be asked for on its own, and one that is not there gives nothing", async () => {
    const pdf = await pdfOf([[595.28, 841.89], [300, 200]]);
    const [second] = await pagesAsImages(pdf, { only: 1 });
    expect((await sharp(second.png).metadata()).width).toBe(1250);
    expect(await pagesAsImages(pdf, { only: 5 })).toEqual([]);
  });

  test("a long PDF is read only so far, and a huge page at a lower resolution", async () => {
    const pages = await pagesAsImages(await pdfOf(Array.from({ length: MAX_PAGES + 3 }, () => [200, 200] as [number, number])));
    expect(pages).toHaveLength(MAX_PAGES);
    const [poster] = await pagesAsImages(await pdfOf([[2384, 3370]]));
    const meta = await sharp(poster.png).metadata();
    expect(poster.dpi).toBeLessThan(300);
    expect(meta.width! * meta.height!).toBeLessThanOrEqual(40_000_000);
  });

  test("a page for the viewer is a colour JPEG at least 2400 px long, and past the last page there is none", async () => {
    const pdf = await pdfOf([[595.28, 841.89]]);
    const meta = await sharp((await pageForViewing(pdf, 0))!).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.channels).toBe(3);
    expect(Math.abs(meta.height! - 2400)).toBeLessThanOrEqual(3);
    // An ID card, 85.6 x 54 mm: drawn big enough to read zoomed in.
    const card = await sharp((await pageForViewing(await pdfOf([[242.6, 153.1]]), 0))!).metadata();
    expect(card.width).toBeGreaterThanOrEqual(2390);
    expect(await pageForViewing(pdf, 1)).toBeNull();
  });

  test("something that is not a PDF is refused", async () => {
    await expect(pagesAsImages(Buffer.from("not a pdf"))).rejects.toThrow();
  });

  test("each page's shape is known before it is drawn, so a card is not laid out as a sheet", async () => {
    expect(await pageShapes(await pdfOf([[200, 200], [242.6, 153.1]]), "application/pdf")).toEqual([1, expect.closeTo(1.585, 2)]);
    const photo = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    expect(await pageShapes(photo, "image/jpeg")).toEqual([1.5]);
    // Shot sideways: EXIF turns it upright on screen, so it is taller than wide.
    const turned = await sharp(photo).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect(await pageShapes(turned, "image/jpeg")).toEqual([200 / 300]);
  });
});
