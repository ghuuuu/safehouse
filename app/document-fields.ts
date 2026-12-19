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
  /** Taken out of what `read` found: the date printed in the same row as a place, say. */
  strip?: RegExp;
};

export const DETAIL = "detail.";
export const isDetailKey = (key: string) => /^detail\.[a-z0-9_]{1,40}$/.test(key);

/** `Label : value` on one line, forgiving what a photo does to the colon. */
const SEP = "[\\s:;=\\-–—]*";
const line = (label: string) => new RegExp(`${label}${SEP}([^\\n]+)`, "i");
const DATE = "(\\d{1,2}\\s*[-./]\\s*\\d{1,2}\\s*[-./]\\s*\\d{4})";
const dateAfter = (label: string) => new RegExp(`${label}\\s*[:;=]?\\s*${DATE}`, "i");
/** `Label : value` where a second column's label may follow on the same line, as a KK prints them. */
const lineUntil = (label: string, next: string) => new RegExp(`${label}${SEP}([^\\n]+?)(?=\\s+(?:${next})\\b|\\s*$)`, "im");
/** The value on the line under its label, as a passport prints them. */
const below = (label: string) => new RegExp(`(?:${label})[^\\n]*\\n\\s*([^\\n]+)`, "i");
/** A date with a month name: `15 MEI 2021`, `24 JUN 1991`. */
const NAMED_DATE = /\b\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4}\b/g;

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
  // "Tempat/Tgl Lahir" on a KTP, "Tempat & Tgl. Lahir" on a SIM.
  tempatLahir: d("tempat_lahir", "Tempat lahir", { read: new RegExp(`Tempat\\s*(?:\\/|&|dan)?\\s*T[gq][l1i|]\\.?\\s*Lahir${SEP}([^,\\n]+?)[\\s,.]*\\d{1,2}\\s*[-./]`, "i") }),
  tanggalLahir: d("tanggal_lahir", "Tanggal lahir", { type: "date", read: new RegExp(`Lahir[^\\n]*?${DATE}`, "i") }),
  jenisKelamin: d("jenis_kelamin", "Jenis kelamin", { options: ["LAKI-LAKI", "PEREMPUAN"], read: /Jenis\s*Kelamin[^\n]*?(LAKI[\s-]*LAKI|PEREMPUAN)/i }),
  // "Gol. Darah : O" on a KTP; "Gol. Darah - Jenis Kelamin : O - PEREMPUAN" on a SIM.
  golDarah: d("golongan_darah", "Golongan darah", { options: ["A", "B", "AB", "O", "-"], read: /Gol\.?\s*Darah\s*(?:-\s*Jenis\s*Kelamin\s*)?[:;=]?\s*(AB|A|B|O|-(?=\s*$))(?=[\s,-]|$)/im }),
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
  // A photo can join the label to the issue date under it instead: a date is not a job.
  pekerjaan: d("pekerjaan", "Pekerjaan", {
    read: new RegExp(`Pekerjaan${SEP}([^\\n]+?)(?:\\s+(?:KOTA|KABUPATEN)\\s[^\\n]*)?$`, "im"),
    strip: /^\d{1,2}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{4}$/,
  }),
  kewarganegaraan: d("kewarganegaraan", "Kewarganegaraan", { options: ["WNI", "WNA"], read: /Kewarga\w*[^\n]*?\b(WNI|WNA)\b/i }),
};
/** The labels of a KK's right-hand column. */
const KK_RIGHT = "Kecamatan|Kabupaten|Kode\\s*Pos|Provinsi";
const NIK = number("NIK", /N[I1l|]K\s*[:;=]?\s*([0-9OoIlSB| ]{16,22})/, [16]);
const berlaku = (label = "Berlaku sampai") => as(core.expires, label, dateAfter("Berlaku\\s*(?:s\\.?\\s*\\/?\\s*d\\.?|sampai|hingga)"));

/**
 * Most of a passport comes from its strip (ocr.server.ts), checked by its own
 * digits; these read the page, for what the strip lacks (issue date, issuing
 * office, place of birth) and for when the strip cannot be read. The three
 * dates are placed by order in `readKind`.
 */
const PASSPORT: FieldDef[] = [
  number("Passport number", /(?:Passport\s*No|No\.?\s*Pas+p?or)[^\n]*\n[^\n]*?\b([A-Z]{1,2}\s?\d{6,8})\b/i),
  d("nama", "Full name", { read: below("Full\\s*Name|Nama\\s*Lengkap") }),
  d("tanggal_lahir", "Date of birth", { type: "date" }),
  d("tempat_lahir", "Place of birth", { read: below("Place\\s*(?:of\\s*)?Birth|Tempat\\s*Lahir"), strip: NAMED_DATE }),
  d("jenis_kelamin", "Sex", { options: ["LAKI-LAKI", "PEREMPUAN"], read: /(?:\bSex\b|Jenis\s*Kelamin)[^\n]*\n[^\n]*?\b([LP]\s*[/I1l|]\s*[MF])\b/i }),
  d("kewarganegaraan", "Nationality", { read: below("Nationality|Kewarganegaraan"), strip: /\s+[LP]\s*[/I1l|]\s*[MF]\b.*$/ }),
  core.issued,
  core.expires,
  // The code under "Country Code", between the type and the number: "P IDN X1234567".
  as(core.issuedBy, "Issuing country", /(?:Country\s*Code|Kode\s*Negara)[^\n]*\n[^\n]*?\b([A-Z]{3})\b/),
  // The register number shares the row: anything with a digit in it is not the office.
  { ...core.place, label: "Issuing office", read: below("Issuing\\s*Office|Kantor\\s*yang\\s*Mengeluarkan"), strip: /\S*\d\S*/g },
];

const NPWP_FIELDS = (holder: string): FieldDef[] => [
  number("NPWP", /NPWP\s*[:;=]?\s*([0-9OoIlSB|.\- ]{15,24})/, [15, 16]),
  // A card prints the name unlabelled, under the number.
  d("nama", holder, { read: /(?:Nama\s*[:;=]\s*|NPWP\s*[:;=]?\s*[0-9OoIlSB|.\- ]{15,24}\s*\n\s*)([^\n]+)/i }),
  // And the address unlabelled, under the NIK.
  d("alamat", "Alamat", { read: /(?:Alamat\s*[:;=]?\s*|NIK\s*[:;=]?\s*[0-9 ]{16,20}\s*\n\s*)([^\n]+)/i }),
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
    // Otherwise the card's own city, in `readKind`.
    as(core.place, "Diterbitkan di", /Pekerjaan[^\n]*?\s((?:KOTA|KABUPATEN)\s[^\n]+)/i),
    // Printed under the city: on the Kewarganegaraan line, alone below
    // Pekerjaan, or joined to the Pekerjaan label by a tilted photo.
    as(core.issued, "Tanggal terbit", new RegExp(`(?:Kewarga\\w*|Pekerjaan(?:[^\\n]*\\n)?)[^\\n]*?${DATE}`, "i")),
  ],
  "Kartu Keluarga (KK)": [
    number("Nomor KK", /\bNo\.?\s*[:;=]?\s*([0-9OoIlSB|| ]{16,22})/, [16]),
    // Two columns: each left-hand value stops where the right-hand label starts.
    d("kepala_keluarga", "Nama kepala keluarga", { read: lineUntil("Nama\\s*Kepala\\s*Keluarga", KK_RIGHT) }),
    { ...id.alamat, read: lineUntil("Alamat", KK_RIGHT) },
    id.rtRw,
    { ...id.kelDesa, read: lineUntil("(?:Kel\\s*\\/?\\s*Desa|Desa\\s*\\/?\\s*Kelurahan)", KK_RIGHT) },
    id.kecamatan,
    d("kabupaten_kota", "Kabupaten/Kota", { read: line("Kabupaten\\s*\\/?\\s*Kota") }),
    d("provinsi", "Provinsi", { read: line("Provinsi") }),
    d("kode_pos", "Kode pos", { read: /Kode\s*Pos\s*[:;=]?\s*(\d{5})/i }),
    as(core.issued, "Dikeluarkan tanggal", dateAfter("Dikeluarkan\\s*Tanggal")),
  ],
  // A sentence, not a form: "Berdasarkan Akta Kelahiran Nomor ... bahwa di SURABAYA
  // pada tanggal empat Februari tahun seribu ... telah lahir BUDI, anak ke satu
  // laki-laki dari ayah ... dan ibu ...". Read across line breaks.
  "Akta kelahiran": [
    number("Nomor akta", /Nomor\s*[:;.]?\s*([0-9A-Z][0-9A-Z./-]{6,})/i),
    d("nama", "Nama", { read: /telah\s+lahir\s*[:;]?\s*([A-Z][^\n,]+?)(?=\s*,|\s+anak\b|\s*$)/im }),
    d("tempat_lahir", "Tempat lahir", { read: /bahwa\s+di\s+([^\n,]+?)\s+pada\s+tanggal/i }),
    d("tanggal_lahir", "Tanggal lahir", { type: "date", read: /pada\s+tanggal\s+([\s\S]{3,60}?\s+tahun\s+[a-z\s]+?)(?=\s+telah\b|\s*[,.]|$)/i }),
    d("nama_ayah", "Nama ayah", { read: /dari\s+(?:suami[\s-]*ist?e?ri|ayah)\s*[:;]?\s*([^\n,]+?)\s+dan\s+/i }),
    d("nama_ibu", "Nama ibu", { read: /dari\s+(?:suami[\s-]*ist?e?ri|ayah)\s*[:;]?\s*[^\n,]+?\s+dan\s+(?:ibu|ist?e?ri)?\s*[:;]?\s*([^\n,.]+)/i }),
    as(core.issuedBy, "Diterbitkan oleh"),
    // "Kutipan ini dikeluarkan di SEMARANG / pada tanggal 20-08-2015".
    as(core.place, "Diterbitkan di", /dikeluarkan\s+di\s+([^\n,]+)/i),
    as(core.issued, "Tanggal terbit", new RegExp(`dikeluarkan\\s+di[\\s\\S]{0,60}?tanggal\\s*[:;=]?\\s*${DATE}`, "i")),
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
    d("golongan", "Golongan", {
      options: ["A", "A Umum", "B1", "B1 Umum", "B2", "B2 Umum", "C", "CI", "CII", "D", "DI"],
      read: /\bSIM\s+(A\s+Umum|B[1I]\s+Umum|B2\s+Umum|B[1I]I?|B2|A|CII|CI|C|DI|D)\b/i,
    }),
    id.nama,
    id.tempatLahir,
    id.tanggalLahir,
    id.golDarah,
    id.jenisKelamin,
    id.alamat,
    id.pekerjaan,
    berlaku(),
    as(core.place, "Diterbitkan di (Polres)", line("Diterbitkan\\s*Oleh")),
    // The last line, a place and the date it was signed: "JAKARTA, 24-06-2024".
    as(core.issued, "Tanggal terbit", new RegExp(`^\\s*[A-Z][A-Z .]+,\\s*${DATE}\\s*$`, "m")),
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

/** Month names as Indonesian and English papers print them, by their first three letters. */
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, peb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8,
  sep: 9, okt: 10, oct: 10, nov: 11, nop: 11, des: 12, dec: 12,
};

/** Indonesian number words, as an Akta writes a date: "empat", "seribu sembilan ratus sembilan puluh". */
export function wordsToNumber(raw: string): number | null {
  const units: Record<string, number> = { satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9 };
  let total = 0;
  let current = 0;
  let any = false;
  for (const word of raw.toLowerCase().replace(/-/g, " ").split(/\s+/).filter(Boolean)) {
    any = true;
    if (word in units) current += units[word];
    else if (word === "sepuluh") current += 10;
    else if (word === "sebelas") current += 11;
    else if (word === "seratus") current += 100;
    else if (word === "seribu") total += 1000;
    else if (word === "belas") current += 10;
    else if (word === "puluh") current = (current % 10) * 10 + current - (current % 10);
    else if (word === "ratus") current = (current % 100) * 100 + current - (current % 100);
    else if (word === "ribu") {
      total += current * 1000;
      current = 0;
    } else return null;
  }
  return any ? total + current : null;
}

/**
 * A date as an Indonesian paper prints it, to `YYYY-MM-DD`, or null: day
 * first in figures (`17-08-1990`), with a month name (`15 MEI 2021`,
 * `24 JUN 1991`), or in words as an Akta does (`empat Februari tahun seribu
 * sembilan ratus sembilan puluh`). Only a day the calendar has.
 */
export function indonesianDate(raw: string): string | null {
  const text = raw.trim();
  const figures = /^(\d{1,2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{4})$/.exec(text);
  const named = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/.exec(text);
  const words = /^(.+?)\s+([A-Za-z]{3,9})\s+tahun\s+(.+)$/i.exec(text);
  let parts: [number, number, number] | null = null;
  if (figures) parts = [Number(figures[1]), Number(figures[2]), Number(figures[3])];
  else if (named && MONTHS[named[2].slice(0, 3).toLowerCase()]) parts = [Number(named[1]), MONTHS[named[2].slice(0, 3).toLowerCase()], Number(named[3])];
  else if (words && MONTHS[words[2].slice(0, 3).toLowerCase()]) {
    const day = /^\d+$/.test(words[1]) ? Number(words[1]) : wordsToNumber(words[1]);
    const year = /^\d{4}$/.test(words[3].trim()) ? Number(words[3]) : wordsToNumber(words[3]);
    if (day && year) parts = [day, MONTHS[words[2].slice(0, 3).toLowerCase()], year];
  }
  if (!parts) return null;
  const [day, month, year] = parts;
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
 * Mediocre by nature (a photographed card, read by a machine), so nothing is
 * claimed as checked except what can be: a NIK whose encoded birth date and sex
 * agree with what was read beside it. When they disagree, both are offered with
 * a note saying one of them is misread.
 */
export function readKind(title: string | null | undefined, raw: string, today = new Date()): KindProposal[] {
  const fields = fieldsFor(title);
  // A full-width colon (：) and its kin, as a page reader sometimes returns them.
  const text = raw.normalize("NFKC");
  const kind = (title ?? "").trim().toLowerCase();
  const out = new Map<string, KindProposal>();

  for (const field of fields) {
    if (!field.read) continue;
    const match = field.read.exec(text);
    if (!match?.[1]) continue;
    // A date written in words can run over a line break; nothing else may.
    // A lone "-" is a value (a KTP's blood type left blank), not a leading dash to tidy off.
    let value = field.type === "date" ? match[1].replace(/\s+/g, " ").trim() : match[1].trim() === "-" ? "-" : tidy(match[1]);
    if (field.strip) value = value.replace(field.strip, " ").replace(/\s+/g, " ").trim();

    if (field.digits) {
      const digits = fixDigits(match[1]);
      if (!field.digits.includes(digits.length)) continue;
      value = digits;
    } else if (field.type === "date") {
      const date = indonesianDate(value);
      if (!date) continue;
      value = date;
    } else if (field.options) {
      const want = value
        .toUpperCase()
        .replace(/\s+/g, " ")
        .replace(/LAKI ?- ?LAKI|LAKI LAKI/, "LAKI-LAKI")
        // A passport prints sex as L/M or P/F.
        .replace(/^L ?[/I1L|] ?M$/, "LAKI-LAKI")
        .replace(/^P ?[/I1L|] ?F$/, "PEREMPUAN");
      const known = field.options.find((o) => o.toUpperCase() === want);
      if (known) value = known;
    }
    if (value) out.set(field.key, { field: field.key, value, source: "page-text", verified: false });
  }

  // A passport's page prints three dates in columns that a read cannot pair
  // with their labels. Their order can: born first, issued, then expiring.
  if (kind === "passport") {
    const dates = [...new Set([...text.matchAll(NAMED_DATE)].map((m) => indonesianDate(m[0])).filter((v): v is string => Boolean(v)))].sort();
    if (dates.length >= 3) {
      const note = "Placed by order on the page: the earliest date as the birth, the latest as the expiry. Check them.";
      const put = (field: string, value: string) => out.has(field) || out.set(field, { field, value, source: "page-text", verified: false, note });
      put("detail.tanggal_lahir", dates[0]);
      put("issued_on", dates[dates.length - 2]);
      put("expires_on", dates[dates.length - 1]);
    }
  }

  // A KTP is issued by the regency or city printed at its top, and prints that
  // name again beside the issue date, where a read joins it to the job.
  const city = kind === "ktp" ? out.get("detail.kabupaten_kota")?.value.replace(/^(?:KOTA|KABUPATEN)\s+/i, "") : undefined;
  if (city) {
    const job = out.get("detail.pekerjaan");
    if (job && job.value.toUpperCase().endsWith(` ${city.toUpperCase()}`)) job.value = job.value.slice(0, -city.length - 1).trim();
    if (!out.has("place_of_issue")) {
      out.set("place_of_issue", { field: "place_of_issue", value: city, source: "page-text", verified: false, note: "The city at the top of the card." });
    }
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
