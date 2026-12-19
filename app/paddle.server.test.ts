import { describe, expect, test } from "vitest";

import { lines } from "./paddle.server";

type Point = [number, number];
const box = (x: number, y: number, w: number, h: number, tilt = 0): Point[] => [
  [x, y],
  [x + w, y + w * tilt],
  [x + w, y + h + w * tilt],
  [x, y + h],
];

describe("boxes into printed lines", () => {
  test("a label and its value, read as two boxes, are one line; lines go top to bottom", () => {
    const text = lines([
      { box: box(300, 100, 200, 20), text: "SITI CONTOH" },
      { box: box(10, 100, 80, 20), text: "Nama :" },
      { box: box(10, 140, 60, 20), text: "NIK :" },
      { box: box(300, 141, 250, 20), text: "3174016406910002" },
    ]);
    expect(text).toBe("Nama : SITI CONTOH\nNIK : 3174016406910002");
  });

  test("a tilted page's lines are not mixed up", () => {
    // Seven degrees: the right end of each line sits lower than the left of the next.
    const tilt = Math.tan((7 * Math.PI) / 180);
    const at = (x: number, y: number, w: number) => box(x, y + x * tilt, w, 20, tilt);
    const text = lines([
      { box: at(10, 100, 100), text: "Nama :" },
      { box: at(400, 100, 200), text: "SITI CONTOH" },
      { box: at(10, 130, 100), text: "Agama :" },
      { box: at(400, 130, 200), text: "ISLAM" },
    ]);
    expect(text).toBe("Nama : SITI CONTOH\nAgama : ISLAM");
  });
});
