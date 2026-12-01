import { describe, expect, test } from "vitest";

import { relationTo } from "./kinship";
import type { TreeEdge, TreePerson } from "./tree";

/** A small fictional family, shaped like the fixture plus a few more branches. */
const person = (ownerId: string, sex: TreePerson["sex"] = null): TreePerson => ({
  ownerId, name: ownerId, deceased: false, sex, papers: 0, age: null,
});
const parent = (from: string, to: string, parentType: TreeEdge["parentType"] = "biological", ended = false): TreeEdge => ({
  from, to, kind: "parent_of", parentType, ended,
});
const spouse = (from: string, to: string, ended = false): TreeEdge => ({ from, to, kind: "spouse_of", parentType: null, ended });

const people = [
  person("rose", "female"), person("frank", "male"),
  person("maya", "female"), person("daniel", "male"), person("nadia", "female"),
  person("ivy", "female"), person("theo", "male"),
  person("sol", "male"), person("kit"), person("lena", "female"), person("bram"),
  person("june", "female"), person("ada", "female"),
];
const edges = [
  spouse("rose", "frank"),
  spouse("daniel", "maya"),
  spouse("daniel", "nadia", true),
  parent("rose", "maya"), parent("frank", "maya"),
  parent("rose", "sol"), parent("frank", "sol"),
  spouse("sol", "june"),
  parent("sol", "kit"),
  parent("maya", "ivy"), parent("daniel", "ivy"),
  parent("daniel", "theo"), parent("nadia", "theo"),
  parent("maya", "theo", "step"),
  parent("rose", "lena", "guardian"),
  parent("rose", "bram", "guardian", true),
  parent("ivy", "ada"),
];

const as = (me: string | null) => (target: string) => relationTo(me, target, people, edges);

describe("how somebody is related to the viewer", () => {
  test.each([
    ["maya", "maya", "You"],
    ["maya", "daniel", "Husband"],
    ["daniel", "maya", "Wife"],
    ["daniel", "nadia", "Former wife"],
    ["maya", "rose", "Mother"],
    ["maya", "frank", "Father"],
    ["maya", "ivy", "Daughter"],
    ["maya", "theo", "Stepson"],
    ["theo", "maya", "Stepmother"],
    ["maya", "sol", "Brother"],
    ["sol", "maya", "Sister"],
    ["ivy", "rose", "Grandmother"],
    ["rose", "ivy", "Granddaughter"],
    ["daniel", "rose", "Mother-in-law"],
    ["rose", "daniel", "Son-in-law"],
    ["daniel", "sol", "Brother-in-law"],
    ["maya", "june", "Sister-in-law"],
    ["ivy", "sol", "Uncle"],
    ["sol", "ivy", "Niece"],
    ["ivy", "kit", "Cousin"],
    ["maya", "kit", "Nephew or niece"],
    ["rose", "lena", "Ward"],
    ["lena", "rose", "Guardian"],
    ["rose", "bram", "Former ward"],
    ["maya", "ada", "Granddaughter"],
    ["rose", "ada", "Great-granddaughter"],
  ])("as %s, %s is %s", (me, target, label) => {
    expect(as(me)(target)).toBe(label);
  });

  test("anybody joined by a longer road is a relative", () => {
    expect(as("lena")("theo")).toBe("Relative");
  });

  test("nobody, for an account that is not a person or a person on no line", () => {
    expect(as(null)("maya")).toBeNull();
    expect(relationTo("maya", "stranger", [...people, person("stranger")], edges)).toBeNull();
  });
});
