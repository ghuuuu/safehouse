/**
 * "What is it?" and "Where does it belong?", as one decision.
 *
 * The name is free text with suggestions (a native <datalist>, no library):
 * the household's own papers, in the words people in Indonesia use for them.
 * Picking a suggestion picks its category too; anything typed that is not on
 * the list still files, and the category is then chosen by hand. A strict
 * dropdown was rejected: the paper that fits no list would be filed as
 * "Other" and lose its name.
 *
 * Presentation only. The server checks the category against the enum as it
 * always has (`upload.server.ts`).
 */

import { useState } from "react";

import { Combobox } from "./combobox";
import { CATEGORIES, categoryName, type Category } from "./documents";

/** PRODUCT.md §Taxonomy, for an Indonesian household. */
export const DOCUMENT_KINDS: Record<Category, string[]> = {
  personal: [
    "Passport",
    "KTP",
    "Kartu Keluarga (KK)",
    "Akta kelahiran",
    "Akta nikah",
    "Buku nikah",
    "Akta cerai",
    "SIM",
    "NPWP",
    "Kartu Identitas Anak (KIA)",
    "Ijazah",
    "Visa",
    "KITAS",
  ],
  medical: [
    "Kartu BPJS Kesehatan",
    "Lab result",
    "Radiology / imaging",
    "Prescription",
    "Vaccination record",
    "Health insurance card",
    "Medical certificate",
    "Hospital discharge summary",
  ],
  business: ["NIB", "Akta pendirian", "SK Kemenkumham", "Izin usaha", "NPWP badan", "Business contract"],
  financial: [
    "Bank statement",
    "Buku tabungan",
    "Insurance policy",
    "SPT Tahunan",
    "Bukti potong pajak",
    "BPJS Ketenagakerjaan",
    "Investment statement",
    "Loan agreement",
  ],
  legal: [
    "Surat wasiat",
    "Sertifikat tanah (SHM)",
    "Sertifikat tanah (SHGB)",
    "Akta jual beli (AJB)",
    "PBB",
    "IMB / PBG",
    "Surat kuasa",
    "BPKB",
    "STNK",
    "Rental agreement",
  ],
  general: ["Warranty", "School report (rapor)", "Receipt", "Membership card", "Manual"],
};

const categoryOf = new Map(
  (Object.entries(DOCUMENT_KINDS) as [Category, string[]][]).flatMap(([category, kinds]) =>
    kinds.map((kind) => [kind.toLowerCase(), category] as const),
  ),
);

/** The category a suggestion belongs to, or null for anything typed freely. */
export function categoryFor(title: string): Category | null {
  return categoryOf.get(title.trim().toLowerCase()) ?? null;
}

/** "Whose is it?" choices: people by name, a business or the household marked as such. */
export function ownerOptions(owners: { id: string; displayName: string; kind: string }[]) {
  return owners.map((o) => ({ value: o.id, label: o.displayName, hint: o.kind === "person" ? undefined : o.kind }));
}

export const KIND_OPTIONS = CATEGORIES.flatMap((c) =>
  DOCUMENT_KINDS[c].map((kind) => ({ value: kind, label: kind, group: categoryName(c) })),
);

export function TitleAndCategory({
  defaultTitle = "",
  defaultCategory = "",
  required = false,
  onTitle,
}: {
  defaultTitle?: string;
  defaultCategory?: string;
  required?: boolean;
  /** The name as it is typed, so a form can show that kind's fields. */
  onTitle?: (title: string) => void;
}) {
  const [category, setCategory] = useState(defaultCategory);

  return (
    <>
      <div className="flex flex-col gap-1.5 text-sm font-medium">
        What is it?
        <Combobox
          name="title"
          label="What is it?"
          free
          required={required}
          defaultValue={defaultTitle}
          placeholder="Search: Passport, KTP, BPJS — or type your own"
          options={KIND_OPTIONS}
          onPick={(option) => setCategory(categoryFor(option.label) ?? category)}
          onText={onTitle}
        />
      </div>

      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Where does it belong?
        <select name="category" required={required} value={category} onChange={(e) => setCategory(e.target.value)} className="field font-normal">
          <option value="" disabled={required}>
            Choose a kind
          </option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {categoryName(c)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
