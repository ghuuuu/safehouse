/**
 * What each kind of paper says, field by field, and how to find each one in
 * the text read off a page.
 *
 * A field is either one of the document's own columns (dates the reminders
 * read, the sealed number, where the original is kept) or a detail, stored in
 * `documents.details` under `detail.<name>`. The number of each kind (NIK,
 * Nomor KK, NPWP...) is always the sealed `identifier`: masked, revealed only
 * behind a password, and logged (D35).
 *
 * A paper whose name is not in the list gets the generic fields, as every
 * paper did before.
 *
 * Client-safe on purpose: the forms draw these, and the server reads with the
 * same definitions, so the two can never disagree about what a KTP has.
 */

export type FieldDef = {
  /** A column name (`expires_on`, `identifier`...) or `detail.<name>`. */
  key: string;
  label: string;
  type?: "date";
  /** Suggestions offered while typing; anything else may still be typed. */
  options?: string[];
  /** Finds the value in read text: capture group 1 is the value. */
  read?: RegExp;
  /** The value is a number of exactly these many digits once misread letters are fixed. */
  digits?: number[];
};

export const DETAIL = "detail.";
export const isDetailKey = (key: string) => /^detail\.[a-z0-9_]{1,40}$/.test(key);

/** `Label : value` on one line, forgiving what a photo does to the colon. */
const SEP = "[\\s:;=\\-–—]*";
const line = (label: string) => new RegExp(`${label}${SEP}([^\\n]+)`, "i");
const DATE = "(\\d{1,2}\\s*[-./]\\s*\\d{1,2}\\s*[-./]\\s*\\d{4})";
const dateAfter = (label: string) => new RegExp(`${label}\\s*[:;=]?\\s*${DATE}`, "i");

const core = {
  dated: { key: "document_date", label: "Dated", type: "date" },
  issued: { key: "issued_on", label: "Issued", type: "date" },
  expires: { key: "expires_on", label: "Expires", type: "date" },
  issuedBy: { key: "issuer_country", label: "Issued by" },
  place: { key: "place_of_issue", label: "Place of issue" },
  kept: { key: "original_location_note", label: "The original is kept" },
} satisfies Record<string, FieldDef>;

const as = (field: FieldDef, label: string, read?: RegExp): FieldDef => ({ ...field, label, ...(read ? { read } : {}) });
const number = (label: string, read?: RegExp, digits?: number[]): FieldDef => ({ key: "identifier", label, read, digits });
const d = (name: string, label: string, more: Omit<FieldDef, "key" | "label"> = {}): FieldDef => ({ key: DETAIL + name, label, ...more });

/** Shared pieces of Indonesian identity papers. */
const id = {
  nama: d("nama", "Nama", { read: line("Nama") }),
  tempatLahir: d("tempat_lahir", "Tempat lahir", { read: new RegExp(`Tempat\\s*\\/?\\s*T[gq][l1i|]\\.?\\s*Lahir${SEP}([^,\\n]+?)[\\s,.]*\\d{1,2}\\s*[-./]`, "i") }),
  tanggalLahir: d("tanggal_lahir", "Tanggal lahir", { type: "date", read: new RegExp(`Lahir[^\\n]*?${DATE}`, "i") }),
  jenisKelamin: d("jenis_kelamin", "Jenis kelamin", { options: ["LAKI-LAKI", "PEREMPUAN"], read: /Jenis\s*Kelamin[^\n]*?(LAKI[\s-]*LAKI|PEREMPUAN)/i }),
  golDarah: d("golongan_darah", "Golongan darah", { options: ["A", "B", "AB", "O", "-"], read: /Gol\.?\s*Darah\s*[:;=]?\s*(AB|A|B|O|-)\b/i }),
  alamat: d("alamat", "Alamat", { read: line("Alamat") }),
  rtRw: d("rt_rw", "RT/RW", { read: /RT\s*\/?\s*RW[^\n\d]*(\d{1,3}\s*\/\s*\d{1,3})/i }),
  kelDesa: d("kel_desa", "Kelurahan/Desa", { read: /(?:Kel\s*\/?\s*Desa|Desa\s*\/?\s*Kelurahan)\s*[:;=]?\s*([^\n]+)/i }),
  kecamatan: d("kecamatan", "Kecamatan", { read: line("Kecamatan") }),
  kabKota: d("kabupaten_kota", "Kabupaten/Kota", { read: /^\s*((?:KABUPATEN|KOTA)\s+[^\n]+)/im }),
  provinsi: d("provinsi", "Provinsi", { read: /^\s*PROVINSI\s+([^\n]+)/im }),
  agama: d("agama", "Agama", { options: ["ISLAM", "KRISTEN", "KATOLIK", "HINDU", "BUDDHA", "KONGHUCU"], read: line("Agama") }),
  perkawinan: d("status_perkawinan", "Status perkawinan", {
    options: ["BELUM KAWIN", "KAWIN", "CERAI HIDUP", "CERAI MATI"],
    read: /Status\s*Perkawina\w*[^\n]*?(BELUM\s*KAWIN|KAWIN|CERAI\s*HIDUP|CERAI\s*MATI)/i,
  }),
  // A KTP prints the issuing city beside this line, and a photo reads it as one line.
  pekerjaan: d("pekerjaan", "Pekerjaan", { read: new RegExp(`Pekerjaan${SEP}([^\\n]+?)(?:\\s+(?:KOTA|KABUPATEN)\\s[^\\n]*)?$`, "im") }),
  kewarganegaraan: d("kewarganegaraan", "Kewarganegaraan", { options: ["WNI", "WNA"], read: /Kewarga\w*[^\n]*?\b(WNI|WNA)\b/i }),
};
const NIK = number("NIK", /N[I1l|]K\s*[:;=]?\s*([0-9OoIlSB| ]{16,22})/, [16]);
const berlaku = (label = "Berlaku sampai") => as(core.expires, label, dateAfter("Berlaku\\s*(?:s\\.?\\s*\\/?\\s*d\\.?|sampai|hingga)"));

const PASSPORT: FieldDef[] = [
  number("Passport number"),
  core.issued,
  core.expires,
  as(core.issuedBy, "Issuing country"),
  as(core.place, "Issuing office"),
];

const NPWP_FIELDS = (holder: string): FieldDef[] => [
  number("NPWP", /NPWP\s*[:;=]?\s*([0-9OoIlSB|.\- ]{15,24})/, [15, 16]),
  d("nama", holder, { read: line("Nama") }),
  id.alamat,
  d("kpp", "KPP", { read: /(KPP\s+[^\n]+)/i }),
  as(core.issued, "Tanggal terdaftar", dateAfter("Terdaftar")),
];

const LAND = (expires: boolean): FieldDef[] => [
  number("Nomor sertifikat"),
  d("nib", "NIB bidang", { read: /NIB\s*[:;=]?\s*([0-9.\s]{8,20})/i }),
  d("luas", "Luas (m²)", { read: /Luas\s*[:;=]?\s*([\d.,]+)/i }),
  d("letak", "Letak tanah"),
  d("pemegang", "Pemegang hak"),
  core.issued,
  ...(expires ? [as(core.expires, "Hak berakhir")] : []),
  as(core.place, "Kantor pertanahan"),
];

/** Fields for each name in the "What is it?" list. Keys are the list's names exactly. */
export const KIND_FIELDS: Record<string, FieldDef[]> = {
  // Personal
  Passport: PASSPORT,
  KTP: [
    NIK,
    id.nama,
    id.tempatLahir,
    id.tanggalLahir,
    id.jenisKelamin,
    id.golDarah,
    id.alamat,
    id.rtRw,
    id.kelDesa,
    id.kecamatan,
    id.kabKota,
    id.provinsi,
    id.agama,
    id.perkawinan,
    id.pekerjaan,
    id.kewarganegaraan,
    d("berlaku_hingga", "Berlaku hingga", { options: ["SEUMUR HIDUP"], read: line("(?:Berlaku\\s*)?Hingga") }),
    as(core.place, "Diterbitkan di", /Pekerjaan[^\n]*?\s((?:KOTA|KABUPATEN)\s[^\n]+)/i),
    // Printed under the city: on the Kewarganegaraan line, or alone below Pekerjaan.
    as(core.issued, "Tanggal terbit", new RegExp(`(?:Kewarga\\w*|Pekerjaan[^\\n]*\\n)[^\\n]*?${DATE}`, "i")),
  ],
  "Kartu Keluarga (KK)": [
    number("Nomor KK", /\bNo\.?\s*[:;=]?\s*([0-9OoIlSB|| ]{16,22})/, [16]),
    d("kepala_keluarga", "Nama kepala keluarga", { read: line("Nama\\s*Kepala\\s*Keluarga") }),
    id.alamat,
    id.rtRw,
    id.kelDesa,
    id.kecamatan,
    d("kabupaten_kota", "Kabupaten/Kota", { read: line("Kabupaten\\s*\\/?\\s*Kota") }),
    d("provinsi", "Provinsi", { read: line("Provinsi") }),
    d("kode_pos", "Kode pos", { read: /Kode\s*Pos\s*[:;=]?\s*(\d{5})/i }),
    as(core.issued, "Dikeluarkan tanggal", dateAfter("Dikeluarkan\\s*Tanggal")),
  ],
  "Akta kelahiran": [
    number("Nomor akta"),
    d("nama", "Nama"),
    id.tempatLahir,
    id.tanggalLahir,
    d("nama_ayah", "Nama ayah"),
    d("nama_ibu", "Nama ibu"),
    as(core.issuedBy, "Diterbitkan oleh"),
    as(core.place, "Diterbitkan di"),
    as(core.issued, "Tanggal terbit"),
  ],
  "Akta nikah": [
    number("Nomor akta"),
    d("suami", "Suami"),
    d("istri", "Istri"),
    d("tanggal_nikah", "Tanggal nikah", { type: "date" }),
    d("tempat_nikah", "Tempat nikah"),
    as(core.issuedBy, "Diterbitkan oleh"),
    as(core.issued, "Tanggal terbit"),
  ],
  "Buku nikah": [
    number("Nomor buku nikah"),
    d("suami", "Suami"),
    d("istri", "Istri"),
    d("tanggal_nikah", "Tanggal nikah", { type: "date" }),
    as(core.issuedBy, "KUA"),
    as(core.issued, "Tanggal terbit"),
  ],
  "Akta cerai": [
    number("Nomor akta"),
    d("pihak_1", "Pihak pertama"),
    d("pihak_2", "Pihak kedua"),
    d("tanggal_cerai", "Tanggal cerai", { type: "date" }),
    as(core.issuedBy, "Pengadilan"),
    as(core.issued, "Tanggal terbit"),
  ],
  SIM: [
    number("Nomor SIM", /(?:No\.?\s*SIM\s*[:;=]?\s*)?\b(\d{4}[\s-]?\d{4}[\s-]?\d{4,6})\b/i, [12, 13, 14]),
    d("golongan", "Golongan", { options: ["A", "A Umum", "B1", "B1 Umum", "B2", "B2 Umum", "C", "CI", "CII", "D", "DI"] }),
    id.nama,
    id.tempatLahir,
    id.tanggalLahir,
    id.alamat,
    berlaku(),
    as(core.place, "Diterbitkan di (Polres)"),
    as(core.issued, "Tanggal terbit"),
  ],
  NPWP: NPWP_FIELDS("Nama"),
  "Kartu Identitas Anak (KIA)": [NIK, id.nama, id.tempatLahir, id.tanggalLahir, id.jenisKelamin, berlaku("Berlaku hingga")],
  Ijazah: [
    number("Nomor ijazah"),
    d("sekolah", "Sekolah / universitas"),
    d("jenjang", "Jenjang", { options: ["SD", "SMP", "SMA", "SMK", "D3", "S1", "S2", "S3"] }),
    d("program", "Program studi"),
    d("tanggal_lulus", "Tanggal lulus", { type: "date" }),
    core.issued,
  ],
  Visa: [number("Visa number"), d("jenis", "Type"), as(core.issuedBy, "Issuing country"), core.issued, core.expires, d("entries", "Entries", { options: ["Single", "Multiple"] })],
  KITAS: [number("Nomor KITAS"), d("jenis", "Jenis"), d("sponsor", "Sponsor"), core.issued, core.expires, as(core.place, "Kantor imigrasi")],

  // Medical
  "Kartu BPJS Kesehatan": [
    number("Nomor kartu", /No\.?\s*Kartu\s*[:;=]?\s*([0-9OoIlSB| ]{13,17})/i, [13]),
    id.nama,
    d("tanggal_lahir", "Tanggal lahir", { type: "date", read: dateAfter("T[gq]l\\.?\\s*Lahir") }),
    d("faskes", "Faskes tingkat I", { read: /Faskes\s*(?:Tingkat\s*I|T[kK]\.?\s*I)?\s*[:;=]?\s*([^\n]+)/i }),
    d("kelas", "Kelas rawat", { options: ["1", "2", "3"] }),
  ],
  "Lab result": [as(core.dated, "Tested"), as(core.issuedBy, "Laboratory / hospital"), d("tests", "Tests"), d("doctor", "Doctor")],
  "Radiology / imaging": [as(core.dated, "Taken"), as(core.issuedBy, "Hospital"), d("examination", "Examination"), d("doctor", "Doctor")],
  Prescription: [core.dated, d("doctor", "Doctor"), as(core.issuedBy, "Clinic / hospital"), d("medicines", "Medicines")],
  "Vaccination record": [as(core.dated, "Given"), d("vaccine", "Vaccine"), d("dose", "Dose"), as(core.issuedBy, "Given at"), d("batch", "Batch number")],
  "Health insurance card": [number("Member number"), as(core.issuedBy, "Insurer"), d("policy", "Policy number"), d("plan", "Plan"), core.expires],
  "Medical certificate": [core.dated, as(core.issuedBy, "Doctor / clinic"), d("purpose", "Purpose"), as(core.expires, "Valid until")],
  "Hospital discharge summary": [
    d("admitted", "Admitted", { type: "date" }),
    as(core.dated, "Discharged"),
    as(core.issuedBy, "Hospital"),
    d("diagnosis", "Diagnosis"),
    d("doctor", "Doctor"),
  ],

  // Business
  NIB: [
    number("NIB", /NIB\s*[:;=]?\s*([0-9OoIlSB| ]{13,16})/i, [13]),
    d("nama_usaha", "Nama pelaku usaha"),
    d("kbli", "KBLI"),
    as(core.issuedBy, "Diterbitkan oleh"),
    core.issued,
  ],
  "Akta pendirian": [number("Nomor akta"), d("nama_perusahaan", "Nama perusahaan"), d("notaris", "Notaris"), as(core.dated, "Tanggal akta")],
  "SK Kemenkumham": [number("Nomor SK", /Nomor\s*[:;=]?\s*(AHU-[^\s]+)/i), d("nama_perusahaan", "Nama perusahaan"), core.issued],
  "Izin usaha": [number("Nomor izin"), d("jenis", "Jenis izin"), as(core.issuedBy, "Diterbitkan oleh"), core.issued, core.expires],
  "NPWP badan": NPWP_FIELDS("Nama badan"),
  "Business contract": [core.dated, d("parties", "Parties"), d("value", "Value"), as(core.expires, "Ends")],

  // Financial
  "Bank statement": [d("bank", "Bank"), number("Account number"), d("period", "Period"), core.dated],
  "Buku tabungan": [
    d("bank", "Bank"),
    number("Nomor rekening", /No\.?\s*Rek(?:ening)?\.?\s*[:;=]?\s*([0-9OoIlSB|\- ]{8,22})/i),
    d("cabang", "Cabang"),
    as(core.issued, "Dibuka"),
  ],
  "Insurance policy": [as(core.issuedBy, "Insurer"), number("Policy number"), d("insured", "Insured"), as(core.issued, "Starts"), as(core.expires, "Ends"), d("premium", "Premium")],
  "SPT Tahunan": [d("tahun", "Tahun pajak"), number("Nomor BPE / NTTE"), d("status", "Status", { options: ["Nihil", "Kurang bayar", "Lebih bayar"] }), as(core.dated, "Tanggal lapor")],
  "Bukti potong pajak": [number("Nomor bukti potong"), d("pemotong", "Pemotong"), d("masa", "Masa pajak"), core.dated],
  "BPJS Ketenagakerjaan": [
    number("Nomor peserta (KPJ)", /(?:KPJ|No\.?\s*Peserta)\s*[:;=]?\s*([0-9OoIlSB| ]{11,14})/i, [11]),
    id.nama,
    d("perusahaan", "Perusahaan"),
    as(core.issued, "Terdaftar"),
  ],
  "Investment statement": [as(core.issuedBy, "Broker / manager"), number("Account number"), d("period", "Period"), core.dated],
  "Loan agreement": [as(core.issuedBy, "Lender"), number("Contract number"), d("amount", "Amount"), as(core.issued, "Signed"), as(core.expires, "Ends")],

  // Legal
  "Surat wasiat": [core.dated, number("Nomor akta"), d("notaris", "Notaris"), d("saksi", "Saksi")],
  "Sertifikat tanah (SHM)": LAND(false),
  "Sertifikat tanah (SHGB)": LAND(true),
  "Akta jual beli (AJB)": [number("Nomor akta"), d("ppat", "PPAT"), d("penjual", "Penjual"), d("pembeli", "Pembeli"), d("objek", "Objek"), core.dated],
  PBB: [
    number("NOP", /NOP\s*[:;=]?\s*([0-9OoIlSB|.\- ]{18,26})/i, [18]),
    d("tahun", "Tahun", { read: /TAHUN\s*[:;=]?\s*(\d{4})/i }),
    d("letak", "Letak objek pajak"),
    d("jumlah", "Pajak terutang"),
    d("jatuh_tempo", "Jatuh tempo", { type: "date", read: dateAfter("Jatuh\\s*Tempo") }),
  ],
  "IMB / PBG": [number("Nomor IMB / PBG"), d("lokasi", "Lokasi"), d("fungsi", "Fungsi bangunan"), as(core.issuedBy, "Diterbitkan oleh"), core.issued],
  "Surat kuasa": [core.dated, d("pemberi", "Pemberi kuasa"), d("penerima", "Penerima kuasa"), d("keperluan", "Untuk"), as(core.expires, "Berlaku sampai")],
  BPKB: [
    number("Nomor BPKB"),
    d("nopol", "Nomor polisi"),
    d("merk", "Merk / tipe"),
    d("rangka", "Nomor rangka"),
    d("mesin", "Nomor mesin"),
    d("pemilik", "Nama pemilik"),
    core.issued,
  ],
  STNK: [
    number("Nomor STNK"),
    d("nopol", "Nomor polisi", { read: /No(?:mor)?\.?\s*Reg(?:istrasi)?\s*[:;=]?\s*([A-Z]{1,2}\s*\d{1,4}\s*[A-Z]{0,3})/i }),
    d("pemilik", "Nama pemilik", { read: line("Nama\\s*Pemilik") }),
    d("merk", "Merk / tipe"),
    d("rangka", "Nomor rangka", { read: line("No(?:mor)?\\.?\\s*Rangka") }),
    d("mesin", "Nomor mesin", { read: line("No(?:mor)?\\.?\\s*Mesin") }),
    berlaku(),
    d("pajak_sampai", "Pajak berlaku sampai", { type: "date" }),
  ],
  "Rental agreement": [core.dated, d("landlord", "Landlord"), d("property", "Property"), d("rent", "Rent"), as(core.issued, "Starts"), as(core.expires, "Ends")],

  // General
  Warranty: [as(core.issuedBy, "Seller / brand"), d("product", "Product"), d("serial", "Serial number"), as(core.dated, "Bought"), as(core.expires, "Warranty ends")],
  "School report (rapor)": [as(core.issuedBy, "School"), d("kelas", "Kelas"), d("semester", "Semester / tahun ajaran"), core.dated],
  Receipt: [as(core.issuedBy, "Shop"), d("item", "Item"), d("amount", "Amount"), core.dated],
  "Membership card": [as(core.issuedBy, "Organisation"), number("Member number"), core.expires],
  Manual: [as(core.issuedBy, "Brand"), d("product", "Product"), d("model", "Model")],
};

/** What every paper had before kinds: still the fields of anything typed freely. */
export const GENERIC_FIELDS: FieldDef[] = [core.dated, core.issued, core.expires, core.issuedBy, core.place, number("Number")];

const byName = new Map(Object.entries(KIND_FIELDS).map(([name, fields]) => [name.toLowerCase(), fields]));

/** The fields of a paper by its name, with where the original is kept always last. */
export function fieldsFor(title: string | null | undefined): FieldDef[] {
  return [...(byName.get((title ?? "").trim().toLowerCase()) ?? GENERIC_FIELDS), core.kept];
}

/* ------------------------------------------------------------------ */
/* Reading a kind's fields out of page text                            */
/* ------------------------------------------------------------------ */

export type KindProposal = { field: string; value: string; source: "page-text"; verified: boolean; note?: string };

/** What a photo does to digits: O for 0, I or l for 1, S for 5, B for 8. */
export function fixDigits(raw: string): string {
  return raw.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/\D/g, "");
}

/** `17-08-1990` (day first, as Indonesian papers print it) to `1990-08-17`, or null. */
export function indonesianDate(raw: string): string | null {
  const m = /^(\d{1,2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A read line, tidied: no leading colon, no run of spaces, no trailing scraps. */
function tidy(raw: string): string {
  return raw.replace(/^[\s:;=\-–—]+/, "").replace(/\s{2,}.*$/, "").replace(/[|_~]+/g, "").trim().slice(0, 120);
}

/**
 * Birth date and sex, as a NIK encodes them: digits 7–12 are DDMMYY, with 40
 * added to the day for a woman. Null when those digits are not a real date.
 */
export function nikFacts(nik: string, today = new Date()): { birthDate: string; sex: "LAKI-LAKI" | "PEREMPUAN" } | null {
  if (!/^\d{16}$/.test(nik)) return null;
  let day = Number(nik.slice(6, 8));
  const sex = day > 40 ? "PEREMPUAN" : "LAKI-LAKI";
  if (day > 40) day -= 40;
  const month = Number(nik.slice(8, 10));
  const yy = Number(nik.slice(10, 12));
  // The century is the one that does not put the birth in the future.
  const year = 2000 + yy > today.getUTCFullYear() ? 1900 + yy : 2000 + yy;
  const birthDate = indonesianDate(`${day}-${month}-${year}`);
  return birthDate ? { birthDate, sex } : null;
}

/**
 * Every field of this kind the text shows, as unconfirmed proposals.
 *
 * Mediocre by nature (a photographed card, read by Tesseract), so nothing is
 * claimed as checked except what can be: a NIK whose encoded birth date and sex
 * agree with what was read beside it. When they disagree, both are offered with
 * a note saying one of them is misread.
 */
export function readKind(title: string | null | undefined, text: string, today = new Date()): KindProposal[] {
  const fields = fieldsFor(title);
  const out = new Map<string, KindProposal>();

  for (const field of fields) {
    if (!field.read) continue;
    const match = field.read.exec(text);
    if (!match?.[1]) continue;
    let value = tidy(match[1]);

    if (field.digits) {
      const digits = fixDigits(match[1]);
      if (!field.digits.includes(digits.length)) continue;
      value = digits;
    } else if (field.type === "date") {
      const date = indonesianDate(value);
      if (!date) continue;
      value = date;
    } else if (field.options) {
      const want = value.toUpperCase().replace(/\s+/g, " ").replace(/LAKI ?- ?LAKI|LAKI LAKI/, "LAKI-LAKI");
      const known = field.options.find((o) => o.toUpperCase() === want);
      if (known) value = known;
    }
    if (value) out.set(field.key, { field: field.key, value, source: "page-text", verified: false });
  }

  // The NIK carries its own check: a birth date and a sex.
  const nik = fields.find((f) => f.key === "identifier" && f.label === "NIK") ? out.get("identifier") : undefined;
  const facts = nik ? nikFacts(nik.value, today) : null;
  if (nik && facts) {
    const born = out.get("detail.tanggal_lahir");
    const sex = out.get("detail.jenis_kelamin");
    const agrees = (!born || born.value === facts.birthDate) && (!sex || sex.value === facts.sex);
    if (agrees && (born || sex)) {
      nik.verified = true;
      nik.note = "Its birth date and sex agree with what is printed beside it.";
      if (born) born.verified = true;
      if (sex) sex.verified = true;
    } else if (!agrees) {
      nik.note = "The NIK and the birth date or sex read beside it disagree, so one of them is misread. Check both.";
    }
    if (!born) out.set("detail.tanggal_lahir", { field: "detail.tanggal_lahir", value: facts.birthDate, source: "page-text", verified: false, note: "Worked out from the NIK." });
    if (!sex) out.set("detail.jenis_kelamin", { field: "detail.jenis_kelamin", value: facts.sex, source: "page-text", verified: false, note: "Worked out from the NIK." });
  } else if (nik) {
    nik.note = "These 16 digits do not hold a real birth date, as a NIK does. Check every digit.";
  }

  return [...out.values()];
}
