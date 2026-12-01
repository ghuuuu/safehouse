/**
 * The family tree's shapes, shared by the server and the drawing.
 *
 * Not `.server`, because the component and the layout import these, and a
 * component that imports a `.server` module drags the database into the
 * browser bundle (see `app/people.ts`).
 */

export type TreePerson = {
  ownerId: string;
  name: string;
  deceased: boolean;
  /** Null when nobody recorded it. */
  sex: "female" | "male" | null;
  /** How many records the vault would list for them, to this viewer. */
  papers: number;
  /** Whole years lived, to today or to the day they died. Null when no birth date. */
  age: number | null;
};

export type TreeEdge = {
  /** For `parent_of`, the parent. A spouse edge is stored once, either way round. */
  from: string;
  to: string;
  kind: "parent_of" | "spouse_of";
  parentType: "biological" | "adoptive" | "step" | "guardian" | null;
  /** A divorce, or a guardianship that ran out. Drawn greyed, not hidden (D33). */
  ended: boolean;
};

export type OwnerLink = { ownerId: string; name: string; papers: number };

export type FamilyTree = {
  /** The viewer's own person, the one every relationship is named from. Null for an account attached to nobody. */
  me: string | null;
  people: TreePerson[];
  edges: TreeEdge[];
  businesses: OwnerLink[];
  households: OwnerLink[];
};
