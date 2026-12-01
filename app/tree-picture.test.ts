import { expect, test } from "vitest";

import { nameLines } from "./tree-picture";

test("a tree card shows the whole name, wrapped at word breaks", () => {
  expect(nameLines("Ira Lesmana")).toEqual(["Ira Lesmana"]);
  expect(nameLines("Gerald Howard Untario")).toEqual(["Gerald Howard", "Untario"]);
  expect(nameLines("Ira Junita Lesmana")).toEqual(["Ira Junita", "Lesmana"]);
});

test("only a name too long for two lines is cut", () => {
  expect(nameLines("Maria Fernanda Gonzalez de la Cruz Santos")).toEqual(["Maria Fernanda", "Gonzalez de la …"]);
});
