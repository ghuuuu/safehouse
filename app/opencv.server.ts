/**
 * OpenCV, compiled to WebAssembly, for the two modules that need it: the page
 * flattener (paper.server.ts) and the page reader (paddle.server.ts).
 */

import { createRequire } from "node:module";

import type cvModule from "@techstark/opencv-js";

export type Cv = typeof cvModule;
let ready: Promise<{ cv: Cv }> | null = null;

/**
 * OpenCV's WebAssembly starts once per process, on first use. The module is a
 * thenable that resolves to itself, so it is never awaited bare: a promise
 * resolved with a thenable follows it again, forever. It is carried out in an
 * object instead, and callers take it out: `const { cv } = await opencv()`.
 *
 * Loaded by Node's own `require` rather than imported: Vite's module runner
 * (dev server, tests) hangs transforming the 10 MB file, which Node loads in a
 * tenth of a second.
 */
export function opencv(): Promise<{ cv: Cv }> {
  ready ??= new Promise((resolve) => {
    const module = createRequire(import.meta.url)("@techstark/opencv-js") as PromiseLike<Cv>;
    module.then((cv) => resolve({ cv }));
  });
  return ready;
}
