/**
 * The vocabulary of the add-member sentence, shared by the form and the server.
 *
 * Separate from `people.server.ts` for a build reason worth knowing: React
 * Router strips `loader` and `action` from the client bundle, but anything a
 * *component* imports goes with it. A select box that reads its options from a
 * `.server` module drags the database into the browser bundle and the build
 * refuses, correctly. Same reason `documents.ts` exists.
 */

export type ParentType = "biological" | "adoptive" | "step" | "guardian";

/** How the new person attaches to somebody already in the tree. */
export type Link =
  /** `otherParentOwnerId`: the child's other parent, given the same kind, so the child hangs from the couple. */
  | { relation: "child_of"; anchorOwnerId: string; parentType: ParentType; otherParentOwnerId?: string | null }
  /** `spouseOfOwnerId`: the anchor's other parent, when the new parent is married to them. */
  | { relation: "parent_of"; anchorOwnerId: string; parentType: ParentType; spouseOfOwnerId?: string | null }
  | { relation: "spouse_of"; anchorOwnerId: string }
  | { relation: "sibling_of"; anchorOwnerId: string };

/**
 * The middle of *"___ is the ___ of ___."*
 *
 * Read from the new person's side, which is the side the form is filling in.
 * "Brother or sister of" rather than "sibling of" because nobody says sibling.
 */
export const RELATIONS = [
  { value: "child_of", label: "child of" },
  { value: "parent_of", label: "parent of" },
  { value: "spouse_of", label: "spouse of" },
  { value: "sibling_of", label: "brother or sister of" },
] as const;

/** The three links that can be drawn between two people already in the tree. */
export const CONNECTIONS = [
  { value: "child_of", label: "child of" },
  { value: "parent_of", label: "parent of" },
  { value: "spouse_of", label: "spouse of" },
] as const;

export type Connection =
  | { ownerId: string; relation: "child_of" | "parent_of"; otherOwnerId: string; parentType: ParentType }
  | { ownerId: string; relation: "spouse_of"; otherOwnerId: string; parentType?: undefined };

/** One of a person's links, read from their side. */
export type PersonLinkRow = {
  id: string;
  /** What the *other* person is to this one. */
  role: "parent" | "child" | "spouse";
  otherOwnerId: string;
  otherName: string;
  parentType: ParentType | null;
  ended: boolean;
  endedOn: string | null;
};

/** Ended rather than removed: a marriage, a guardianship, a step-parent's. A blood or adoptive parent never ends (D16). */
export function canEnd(link: Pick<PersonLinkRow, "role" | "parentType" | "ended">): boolean {
  return !link.ended && (link.role === "spouse" || link.parentType === "guardian" || link.parentType === "step");
}

/** "Step-parent", "Ward", "Former spouse": what the other person is, in words. */
export function linkLabel(link: Pick<PersonLinkRow, "role" | "parentType" | "ended">): string {
  const words =
    link.role === "spouse"
      ? "Spouse"
      : link.role === "parent"
        ? { biological: "Parent", adoptive: "Adoptive parent", step: "Step-parent", guardian: "Guardian" }[link.parentType ?? "biological"]
        : { biological: "Child", adoptive: "Adopted child", step: "Stepchild", guardian: "Ward" }[link.parentType ?? "biological"];
  return link.ended ? `Former ${words.toLowerCase()}` : words;
}

export type Sex = "female" | "male";

/** Optional on the form: leaving it blank records nothing (D33). */
export const SEXES: { value: Sex; label: string }[] = [
  { value: "female", label: "female" },
  { value: "male", label: "male" },
];

export const PARENT_TYPES: { value: ParentType; label: string }[] = [
  { value: "biological", label: "biological" },
  { value: "adoptive", label: "adoptive" },
  { value: "step", label: "step" },
  { value: "guardian", label: "guardian" },
];
