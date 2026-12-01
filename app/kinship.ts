/**
 * How a person on the tree is related to whoever is looking at it, in a word:
 * "Mother", "Stepson", "Sister-in-law". Pure, and worked out only from the
 * people and lines the viewer was already sent, so it can name nothing the
 * policies did not hand over. A relation that runs through somebody hidden is
 * simply not found.
 *
 * Blood relations past the first step follow birth and adoption only. A step
 * or guardian line names the two people on it ("Stepmother", "Ward") and is
 * not walked further: a step-parent's mother is not anybody's grandmother.
 *
 * ponytail: named relations stop at cousins and great-grandparents; anyone
 * further, but on the same tree, is "Relative". Add second cousins and
 * great-aunts when a household needs them.
 */

import type { TreeEdge, TreePerson } from "./tree";

type Sex = TreePerson["sex"];

const word = (sex: Sex, female: string, male: string, either: string) =>
  sex === "female" ? female : sex === "male" ? male : either;

export function relationTo(me: string | null, target: string, people: TreePerson[], edges: TreeEdge[]): string | null {
  if (!me) return null;
  if (me === target) return "You";
  const sex = people.find((p) => p.ownerId === target)?.sex ?? null;

  // Direct lines first: they carry their own kind (step, guardian, ended).
  for (const edge of edges) {
    const touches = (a: string, b: string) => edge.from === a && edge.to === b;
    if (edge.kind === "spouse_of" && (touches(me, target) || touches(target, me))) {
      const name = word(sex, "Wife", "Husband", "Spouse");
      return edge.ended ? `Former ${name.toLowerCase()}` : name;
    }
    if (edge.kind !== "parent_of") continue;
    const former = (name: string) => (edge.ended ? `Former ${name.toLowerCase()}` : name);
    if (touches(target, me)) {
      if (edge.parentType === "guardian") return former("Guardian");
      if (edge.parentType === "step") return former(word(sex, "Stepmother", "Stepfather", "Step-parent"));
      return former(word(sex, "Mother", "Father", "Parent"));
    }
    if (touches(me, target)) {
      if (edge.parentType === "guardian") return former("Ward");
      if (edge.parentType === "step") return former(word(sex, "Stepdaughter", "Stepson", "Stepchild"));
      return former(word(sex, "Daughter", "Son", "Child"));
    }
  }

  // Everything further follows birth and adoption, and marriages still running.
  const blood = edges.filter((e) => e.kind === "parent_of" && !e.ended && (e.parentType === "biological" || e.parentType === "adoptive"));
  const parentsOf = (id: string) => blood.filter((e) => e.to === id).map((e) => e.from);
  const childrenOf = (id: string) => blood.filter((e) => e.from === id).map((e) => e.to);
  const spousesOf = (id: string) =>
    edges.filter((e) => e.kind === "spouse_of" && !e.ended && (e.from === id || e.to === id)).map((e) => (e.from === id ? e.to : e.from));
  const siblingsOf = (id: string) => new Set(parentsOf(id).flatMap(childrenOf).filter((s) => s !== id));
  const has = (ids: Iterable<string>) => new Set(ids).has(target);

  // Up and down the generations, as far as the tree goes.
  for (const [step, female, male, either] of [
    [parentsOf, "grandmother", "grandfather", "grandparent"],
    [childrenOf, "granddaughter", "grandson", "grandchild"],
  ] as const) {
    let ring = [me];
    for (let n = 1; n <= 6 && ring.length > 0; n++) {
      ring = ring.flatMap(step);
      if (n < 2 || !ring.includes(target)) continue;
      // 2 grandmother, 3 great-grandmother, 4 great-great-grandmother.
      const name = "great-".repeat(n - 2) + word(sex, female, male, either);
      return name[0].toUpperCase() + name.slice(1);
    }
  }

  if (has(siblingsOf(me))) return word(sex, "Sister", "Brother", "Sibling");
  if (has(spousesOf(me).flatMap(parentsOf))) return word(sex, "Mother-in-law", "Father-in-law", "Parent-in-law");
  if (has(childrenOf(me).flatMap(spousesOf))) return word(sex, "Daughter-in-law", "Son-in-law", "Child-in-law");
  if (has([...spousesOf(me).flatMap((s) => [...siblingsOf(s)]), ...[...siblingsOf(me)].flatMap(spousesOf)])) {
    return word(sex, "Sister-in-law", "Brother-in-law", "Sibling-in-law");
  }
  const parentsSiblings = parentsOf(me).flatMap((p) => [...siblingsOf(p)]);
  if (has(parentsSiblings)) return word(sex, "Aunt", "Uncle", "Aunt or uncle");
  if (has([...siblingsOf(me)].flatMap(childrenOf))) return word(sex, "Niece", "Nephew", "Nephew or niece");
  if (has(parentsSiblings.flatMap(childrenOf))) return "Cousin";

  // On the same tree by some longer road.
  const seen = new Set([me]);
  const queue = [me];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const e of edges) {
      const next = e.from === id ? e.to : e.to === id ? e.from : null;
      if (next === null || seen.has(next)) continue;
      if (next === target) return "Relative";
      seen.add(next);
      queue.push(next);
    }
  }
  return null;
}
