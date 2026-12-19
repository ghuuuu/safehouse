/**
 * The page reader (D52): PaddleOCR's PP-OCRv6 small models, run in this process
 * on ONNX Runtime's WebAssembly build.
 *
 * Two networks. The first marks where text is on the page, as a probability
 * per pixel; the boxes are cut out of that map. The second reads each box, a
 * line or a word, as characters. Both models and their alphabet are in
 * `ocr-models/`, vendored with their provenance in its README.
 *
 * A port of RapidOCR's pipeline (Apache-2.0), the one measured in the
 * December 2026 bake-off: same sizes, thresholds and normalisation, so the
 * numbers there hold here. Two deliberate differences, both cheaper and
 * neither measurable on that set: the unclip of a box is done on its rectangle
 * rather than through a polygon-clipping library, which for a rectangle is
 * the same answer, and the 180-degree line classifier is not run, because the
 * page's orientation is settled before this is called.
 *
 * WebAssembly rather than the native runtime because the native one has no
 * build for Alpine's C library (D27's reason for staying on Tesseract).
 *
 * Nothing here logs. A box's position says what is printed where.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type * as Ort from "onnxruntime-web";
import sharp from "sharp";

import { opencv, type Cv } from "./opencv.server";

const DIR = process.env.SAFEHOUSE_OCR_MODELS_DIR ?? join(process.cwd(), "ocr-models");
const DET = "PP-OCRv6_det_small.onnx";
const REC = "PP-OCRv6_rec_small.onnx";
const KEYS = "PP-OCRv6_rec_small.keys.txt";

/** RapidOCR's defaults, which are PaddleOCR's. */
const MAX_SIDE = 2000;
const DET_MIN_SIDE = 736;
const BIN_THRESH = 0.3;
const BOX_THRESH = 0.5;
const UNCLIP = 1.6;
const MAX_BOXES = 1000;
const REC_HEIGHT = 48;
const REC_MIN_RATIO = 320 / 48;
const REC_BATCH = 6;
const TEXT_SCORE = 0.5;

/**
 * Four of the mini PC's twelve threads. A page takes about a second; the vault
 * is serving other people meanwhile.
 */
const THREADS = Number(process.env.SAFEHOUSE_OCR_THREADS ?? 4);

type Point = [number, number];
type Engine = { ort: typeof Ort; det: Ort.InferenceSession; rec: Ort.InferenceSession; keys: string[] };

let engine: Promise<Engine> | null = null;

function load(): Promise<Engine> {
  engine ??= (async () => {
    const ort = await import("onnxruntime-web");
    ort.env.wasm.numThreads = THREADS;
    const [det, rec, keys] = await Promise.all([
      readFile(join(DIR, DET)).then((b) => ort.InferenceSession.create(b)),
      readFile(join(DIR, REC)).then((b) => ort.InferenceSession.create(b)),
      readFile(join(DIR, KEYS), "utf8"),
    ]);
    // Index 0 is CTC's blank and the last is a space, as PaddleOCR builds it.
    return { ort, det, rec, keys: ["", ...keys.split("\n").filter((k) => k !== ""), " "] };
  })();
  // A failed load is retried next time rather than cached as a failure.
  engine.catch(() => (engine = null));
  return engine;
}

/** Whether the models are where they should be. False on a checkout without them. */
export async function paddleAvailable(): Promise<boolean> {
  const { access } = await import("node:fs/promises");
  try {
    await Promise.all([DET, REC, KEYS].map((f) => access(join(DIR, f))));
    return true;
  } catch {
    return false;
  }
}

/** One page at a time: two at once would only double the memory and halve each. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * A page's text, one printed line per line, top to bottom.
 *
 * Throws when the models cannot be loaded; a page with nothing on it is "".
 */
export function readPagePaddle(image: Buffer): Promise<string> {
  const job = queue.then(() => read(image));
  queue = job.catch(() => {});
  return job;
}

async function read(image: Buffer): Promise<string> {
  const { ort, det, rec, keys } = await load();
  const { cv } = await opencv();

  const { data, info } = await sharp(image, { limitInputPixels: 40_000_000 })
    .autoOrient()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const page = new cv.Mat(info.height, info.width, cv.CV_8UC3);
  page.data.set(data);
  // The models were trained on OpenCV's channel order.
  cv.cvtColor(page, page, cv.COLOR_RGB2BGR);

  try {
    const boxes = await detect(cv, ort, det, page);
    const crops = boxes.map((box) => crop(cv, page, box));
    try {
      const reads = await recognise(cv, ort, rec, keys, crops);
      return lines(boxes.map((box, i) => ({ box, ...reads[i] })).filter((r) => r.text.trim() && r.score >= TEXT_SCORE));
    } finally {
      for (const c of crops) c.delete();
    }
  } finally {
    page.delete();
  }
}

/* ------------------------------------------------------------------ */
/* Where the text is                                                   */
/* ------------------------------------------------------------------ */

async function detect(cv: Cv, ort: typeof Ort, det: Ort.InferenceSession, page: InstanceType<Cv["Mat"]>): Promise<Point[][]> {
  const h = page.rows;
  const w = page.cols;

  // Up so the short side is at least 736, then to multiples of 32.
  const ratio = Math.min(h, w) < DET_MIN_SIDE ? DET_MIN_SIDE / Math.min(h, w) : 1;
  const rh = Math.round(Math.trunc(h * ratio) / 32) * 32;
  const rw = Math.round(Math.trunc(w * ratio) / 32) * 32;

  const resized = new cv.Mat();
  cv.resize(page, resized, new cv.Size(rw, rh), 0, 0, cv.INTER_LINEAR);
  const input = chw(resized.data, rh, rw, rw);
  resized.delete();

  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, rh, rw]) });
  const pred = out[det.outputNames[0]].data as Float32Array;

  const bitmap = new cv.Mat(rh, rw, cv.CV_8UC1);
  for (let i = 0; i < pred.length; i++) bitmap.data[i] = pred[i] > BIN_THRESH ? 255 : 0;
  const kernel = cv.Mat.ones(2, 2, cv.CV_8U);
  cv.dilate(bitmap, bitmap, kernel);
  kernel.delete();

  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(bitmap, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
  bitmap.delete();
  hierarchy.delete();

  const boxes: Point[][] = [];
  for (let i = 0; i < Math.min(contours.size(), MAX_BOXES); i++) {
    const contour = contours.get(i);
    const rect = cv.minAreaRect(contour);
    contour.delete();
    if (Math.min(rect.size.width, rect.size.height) < 3) continue;

    if (score(pred, rw, rh, corners(rect)) < BOX_THRESH) continue;

    // Grow the box by the margin the network was trained to leave off.
    const { width: bw, height: bh } = rect.size;
    const d = (bw * bh * UNCLIP) / (2 * (bw + bh));
    const grown = { center: rect.center, size: { width: bw + 2 * d, height: bh + 2 * d }, angle: rect.angle };
    if (Math.min(grown.size.width, grown.size.height) < 5) continue;

    const box = clockwise(
      corners(grown).map(([x, y]): Point => [
        Math.min(Math.max(Math.round((x / rw) * w), 0), w - 1),
        Math.min(Math.max(Math.round((y / rh) * h), 0), h - 1),
      ]),
    );
    if (distance(box[0], box[1]) <= 3 || distance(box[0], box[3]) <= 3) continue;
    boxes.push(box);
  }
  contours.delete();
  return boxes;
}

/** OpenCV's RotatedRect::points, in its order. */
function corners(rect: { center: { x: number; y: number }; size: { width: number; height: number }; angle: number }): Point[] {
  const angle = (rect.angle * Math.PI) / 180;
  const b = Math.cos(angle) * 0.5;
  const a = Math.sin(angle) * 0.5;
  const { x: cx, y: cy } = rect.center;
  const { width: sw, height: sh } = rect.size;
  const p0: Point = [cx - a * sh - b * sw, cy + b * sh - a * sw];
  const p1: Point = [cx + a * sh - b * sw, cy - b * sh - a * sw];
  return [p0, p1, [2 * cx - p0[0], 2 * cy - p0[1]], [2 * cx - p1[0], 2 * cy - p1[1]]];
}

/** Top left, top right, bottom right, bottom left. */
function clockwise(points: Point[]): Point[] {
  const byX = [...points].sort((p, q) => p[0] - q[0]);
  const [tl, bl] = byX.slice(0, 2).sort((p, q) => p[1] - q[1]);
  const [tr, br] = byX.slice(2).sort((p, q) => p[1] - q[1]);
  return [tl, tr, br, bl];
}

/** The mean probability inside a box: how sure the network is that this is text. */
function score(pred: Float32Array, w: number, h: number, box: Point[]): number {
  const xs = box.map((p) => p[0]);
  const ys = box.map((p) => p[1]);
  const x0 = Math.min(Math.max(Math.floor(Math.min(...xs)), 0), w - 1);
  const x1 = Math.min(Math.max(Math.ceil(Math.max(...xs)), 0), w - 1);
  const y0 = Math.min(Math.max(Math.floor(Math.min(...ys)), 0), h - 1);
  const y1 = Math.min(Math.max(Math.ceil(Math.max(...ys)), 0), h - 1);
  const quad = box.map(([x, y]): Point => [Math.trunc(x), Math.trunc(y)]);

  let sum = 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!inside(quad, x, y)) continue;
      sum += pred[y * w + x];
      count++;
    }
  }
  return count ? sum / count : 0;
}

/** Inside or on the edge of a convex quadrilateral, either winding. */
function inside(quad: Point[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = quad[i];
    const [bx, by] = quad[(i + 1) % 4];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

const distance = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** One box cut out and turned flat, as the reader expects a line. */
function crop(cv: Cv, page: InstanceType<Cv["Mat"]>, box: Point[]) {
  const width = Math.trunc(Math.max(distance(box[0], box[1]), distance(box[2], box[3])));
  const height = Math.trunc(Math.max(distance(box[0], box[3]), distance(box[1], box[2])));
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, box.flat());
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height]);
  const matrix = cv.getPerspectiveTransform(from, to);
  const out = new cv.Mat();
  cv.warpPerspective(page, out, matrix, new cv.Size(width, height), cv.INTER_CUBIC, cv.BORDER_REPLICATE, new cv.Scalar());
  from.delete();
  to.delete();
  matrix.delete();
  // A box much taller than wide is a vertical line of text.
  if (out.rows / out.cols >= 1.5) cv.rotate(out, out, cv.ROTATE_90_COUNTERCLOCKWISE);
  return out;
}

/* ------------------------------------------------------------------ */
/* What it says                                                        */
/* ------------------------------------------------------------------ */

async function recognise(
  cv: Cv,
  ort: typeof Ort,
  rec: Ort.InferenceSession,
  keys: string[],
  crops: InstanceType<Cv["Mat"]>[],
): Promise<{ text: string; score: number }[]> {
  const results: { text: string; score: number }[] = crops.map(() => ({ text: "", score: 0 }));
  // Similar widths batched together waste the least padding.
  const order = crops.map((_, i) => i).sort((a, b) => crops[a].cols / crops[a].rows - crops[b].cols / crops[b].rows);

  for (let start = 0; start < order.length; start += REC_BATCH) {
    const batch = order.slice(start, start + REC_BATCH);
    const maxRatio = Math.max(REC_MIN_RATIO, ...batch.map((i) => crops[i].cols / crops[i].rows));
    const width = Math.trunc(REC_HEIGHT * maxRatio);
    const plane = REC_HEIGHT * width;
    const input = new Float32Array(batch.length * 3 * plane);

    batch.forEach((index, n) => {
      const c = crops[index];
      const resizedWidth = Math.min(width, Math.ceil(REC_HEIGHT * (c.cols / c.rows)));
      const resized = new cv.Mat();
      cv.resize(c, resized, new cv.Size(resizedWidth, REC_HEIGHT), 0, 0, cv.INTER_LINEAR);
      input.set(chw(resized.data, REC_HEIGHT, resizedWidth, width), n * 3 * plane);
      resized.delete();
    });

    const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor("float32", input, [batch.length, 3, REC_HEIGHT, width]) });
    const probs = out[rec.outputNames[0]];
    const [, steps, classes] = probs.dims;
    if (classes !== keys.length) throw new Error(`alphabet has ${keys.length} entries, model has ${classes}`);
    const p = probs.data as Float32Array;

    batch.forEach((index, n) => {
      let text = "";
      let total = 0;
      let count = 0;
      let previous = -1;
      for (let t = 0; t < steps; t++) {
        const row = (n * steps + t) * classes;
        let best = 0;
        for (let k = 1; k < classes; k++) if (p[row + k] > p[row + best]) best = k;
        // CTC: a repeat is one character, and 0 is the blank between them.
        if (best !== 0 && best !== previous) {
          text += keys[best];
          total += p[row + best];
          count++;
        }
        previous = best;
      }
      results[index] = { text, score: count ? total / count : 0 };
    });
  }
  return results;
}

/**
 * Interleaved 8-bit pixels into planar floats in [-1, 1], left-aligned in a
 * row `stride` wide; the padding stays 0.
 */
function chw(pixels: Uint8Array, h: number, w: number, stride: number): Float32Array {
  const plane = h * stride;
  const out = new Float32Array(3 * plane);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 3;
      const to = y * stride + x;
      out[to] = pixels[from] / 127.5 - 1;
      out[plane + to] = pixels[from + 1] / 127.5 - 1;
      out[2 * plane + to] = pixels[from + 2] / 127.5 - 1;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Boxes into lines                                                    */
/* ------------------------------------------------------------------ */

/**
 * The boxes as printed lines: the page's tilt undone by the median angle of
 * the wider boxes, then boxes whose centres sit within half a line height of
 * each other joined left to right. A label and its value are separate boxes on
 * a KTP, and the field rules (document-fields.ts) need them on one line.
 */
export function lines(reads: { box: Point[]; text: string }[]): string {
  const angles = reads
    .filter(({ box }) => box[1][0] - box[0][0] > 40)
    .map(({ box }) => Math.atan2(box[1][1] - box[0][1], box[1][0] - box[0][0]))
    .sort((a, b) => a - b);
  const median = angles.length ? (angles.length % 2 ? angles[angles.length >> 1] : (angles[angles.length / 2 - 1] + angles[angles.length / 2]) / 2) : 0;
  const cos = Math.cos(-median);
  const sin = Math.sin(-median);

  const items = reads
    .map(({ box, text }) => {
      const xs = box.map(([x, y]) => x * cos - y * sin);
      const ys = box.map(([x, y]) => x * sin + y * cos);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      return { cy: (top + bottom) / 2, h: bottom - top, x: Math.min(...xs), text };
    })
    .sort((a, b) => a.cy - b.cy || a.h - b.h || a.x - b.x);

  const rows: { cy: number; h: number; items: { x: number; text: string }[] }[] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (last && Math.abs(item.cy - last.cy) < 0.5 * Math.max(item.h, last.h)) last.items.push(item);
    else rows.push({ cy: item.cy, h: item.h, items: [item] });
  }
  return rows.map((row) => row.items.sort((a, b) => a.x - b.x).map((i) => i.text).join(" ")).join("\n");
}
