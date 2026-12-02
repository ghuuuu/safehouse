/**
 * The pages of a PDF as pictures, for a reader that only reads pictures (D27).
 *
 * A scanned PDF is a photograph in a wrapper: no text layer, so Tesseract has
 * to be shown each page as an image. PDFium (the engine inside Chrome, built
 * to WebAssembly) draws them here, on this machine (D26).
 *
 * Nothing in this module logs: a page count and size say what kind of paper
 * it is.
 */

import { createRequire } from "node:module";

import sharp from "sharp";

type Library = Awaited<ReturnType<typeof import("@hyzyla/pdfium").PDFiumLibrary.init>>;
let ready: Promise<Library> | null = null;

/**
 * Started once per process. Loaded by Node's own `require`, as OpenCV is
 * (paper.server.ts): Vite's module runner is not trusted with a WebAssembly
 * blob this size.
 */
function pdfium(): Promise<Library> {
  ready ??= (createRequire(import.meta.url)("@hyzyla/pdfium") as typeof import("@hyzyla/pdfium")).PDFiumLibrary.init();
  return ready;
}

/** 300 dpi: what Tesseract is tuned for. */
const DPI = 300;
/** The same ceiling the reader keeps for a photo (ocr.server.ts). */
const MAX_PIXELS = 40_000_000;
/**
 * The most pages read from one PDF. A passport, a certificate or a bill puts
 * what matters on its first pages; a 300-page policy read in full would hold a
 * home server for minutes.
 */
export const MAX_PAGES = 10;

/**
 * Each page as a greyscale PNG at 300 dpi (less, for a page so large that 300
 * dpi would exceed the pixel ceiling), up to `max`, or only page `only`.
 * Throws for a PDF PDFium cannot open.
 */
export async function pagesAsImages(
  bytes: Buffer,
  { max = MAX_PAGES, only }: { max?: number; only?: number } = {},
): Promise<{ png: Buffer; dpi: number }[]> {
  const library = await pdfium();
  const document = await library.loadDocument(new Uint8Array(bytes));
  try {
    const count = document.getPageCount();
    const indices = only === undefined ? [...Array(Math.min(max, count)).keys()] : only < count ? [only] : [];
    const out: { png: Buffer; dpi: number }[] = [];
    for (const i of indices) {
      const page = document.getPage(i);
      try {
        const { originalWidth: width, originalHeight: height } = page.getOriginalSize();
        const fit = Math.sqrt(MAX_PIXELS / Math.max(1, ((width * DPI) / 72) * ((height * DPI) / 72)));
        const dpi = Math.floor(DPI * Math.min(1, fit));
        const image = await page.render({
          scale: dpi / 72,
          colorSpace: "Gray",
          render: (raw) => sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 1 } }).withMetadata({ density: dpi }).png().toBuffer(),
        });
        out.push({ png: Buffer.from(image.data), dpi });
      } finally {
        page.close();
      }
    }
    return out;
  } finally {
    document.destroy();
  }
}

/**
 * Page `index` as a colour JPEG for the record page's viewer, or null past the
 * last page. Its long side is at least 2400 px (an A4 page at about 200 dpi; an
 * ID card far more), so it stays sharp zoomed in on a phone; never under
 * 150 dpi, never over 16 megapixels. Drawn here because a phone's browser shows a framed PDF as an
 * "Open" button, not the page.
 */
export async function pageForViewing(bytes: Buffer, index: number): Promise<Buffer | null> {
  const library = await pdfium();
  const document = await library.loadDocument(new Uint8Array(bytes));
  try {
    if (index < 0 || index >= document.getPageCount()) return null;
    const page = document.getPage(index);
    try {
      const { originalWidth: w, originalHeight: h } = page.getOriginalSize();
      const scale = Math.min(Math.max(150 / 72, 2400 / Math.max(w, h, 1)), Math.sqrt(16_000_000 / Math.max(1, w * h)));
      const image = await page.render({
        scale,
        colorSpace: "RGBA",
        render: (raw) => sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer(),
      });
      return Buffer.from(image.data);
    } finally {
      page.close();
    }
  } finally {
    document.destroy();
  }
}

/**
 * Each page's width over its height, so the viewer can lay pages out at their
 * real shape before their pictures arrive: a PDF's page sizes, or an image's
 * size turned as its EXIF orientation turns it on screen. Reads no pixels.
 */
export async function pageShapes(bytes: Buffer, mime: string): Promise<number[]> {
  if (mime !== "application/pdf") {
    const { width = 1, height = 1, orientation = 1 } = await sharp(bytes).metadata();
    return [orientation >= 5 ? height / width : width / height];
  }
  const library = await pdfium();
  const document = await library.loadDocument(new Uint8Array(bytes));
  try {
    return Array.from({ length: document.getPageCount() }, (_, i) => {
      const page = document.getPage(i);
      try {
        const { originalWidth: w, originalHeight: h } = page.getOriginalSize();
        return w / Math.max(1, h);
      } finally {
        page.close();
      }
    });
  } finally {
    document.destroy();
  }
}
