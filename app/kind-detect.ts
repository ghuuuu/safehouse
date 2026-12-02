/**
 * What kind of paper a file is, guessed before anybody says: first from its
 * file name (people name scans "KTP Budi.jpg"), then, if that says nothing,
 * from the words printed on it once it has been read. A guess only: it fills
 * "What is it?", which a person checks before filing like every other field.
 *
 * Each title is one of DOCUMENT_KINDS, so its category comes with it. Order
 * matters: the more specific paper first (a KK mentions NIK; a KIA is not a KTP).
 */

import { categoryFor } from "./document-kinds";
import type { Category } from "./documents";

type Rule = { title: string; name: RegExp; text?: RegExp };

const RULES: Rule[] = [
  { title: "Kartu Keluarga (KK)", name: /kartu keluarga|\bkk\b/i, text: /KARTU\s+KELUARGA/i },
  { title: "Kartu Identitas Anak (KIA)", name: /kartu identitas anak|\bkia\b/i, text: /KARTU\s+IDENTITAS\s+ANAK/i },
  { title: "Kartu BPJS Kesehatan", name: /bpjs\s*kes/i, text: /BPJS\s*KESEHATAN/i },
  { title: "BPJS Ketenagakerjaan", name: /bpjs\s*(tk|ketenagakerjaan)/i, text: /BPJS\s*KETENAGAKERJAAN/i },
  { title: "NPWP badan", name: /npwp badan/i },
  { title: "NPWP", name: /\bnpwp\b/i, text: /NOMOR\s+POKOK\s+WAJIB\s+PAJAK|\bNPWP\b/i },
  { title: "KTP", name: /\b(e ?)?ktp\b|kartu tanda penduduk/i, text: /KARTU\s+TANDA\s+PENDUDUK|\bNIK\b[\s\S]{0,600}(Gol\.?\s*Darah|Berlaku\s+Hingga)/i },
  { title: "Akta kelahiran", name: /akt[ae] ?(ke)?lahir|birth cert/i, text: /AKTA\s+KELAHIRAN|BIRTH\s+CERTIFICATE/i },
  { title: "Akta cerai", name: /akt[ae] ?(cerai|perceraian)|divorce/i, text: /AKTA\s+(PER)?CERAI/i },
  { title: "Buku nikah", name: /buku nikah/i, text: /BUKU\s+NIKAH/i },
  { title: "Akta nikah", name: /akt[ae] ?(nikah|perkawinan)|marriage cert/i, text: /AKTA\s+(NIKAH|PERKAWINAN)/i },
  { title: "Passport", name: /pass?port|paspor/i, text: /\bPASPOR\b|\bPASSPORT\b|^P<[A-Z<]{3}/im },
  { title: "SIM", name: /\bsim\b|driv(ing|er'?s?) licen[cs]e/i, text: /SURAT\s+IZIN\s+MENGEMUDI|DRIVING\s+LICEN[CS]E/i },
  { title: "KITAS", name: /\bkitas\b/i, text: /IZIN\s+TINGGAL\s+TERBATAS|\bKITAS\b/i },
  { title: "Visa", name: /\bvisa\b/i },
  { title: "Ijazah", name: /ijazah|diploma/i, text: /\bIJAZAH\b/i },
  { title: "NIB", name: /\bnib\b/i, text: /NOMOR\s+INDUK\s+BERUSAHA/i },
  { title: "BPKB", name: /\bbpkb\b/i, text: /BUKU\s+PEMILIK\s+KENDARAAN/i },
  { title: "STNK", name: /\bstnk\b/i, text: /SURAT\s+TANDA\s+NOMOR\s+KENDARAAN/i },
  { title: "Sertifikat tanah (SHM)", name: /\bshm\b|hak milik/i, text: /SERTIPIKAT[\s\S]{0,300}HAK\s+MILIK/i },
  { title: "Sertifikat tanah (SHGB)", name: /\bs?hgb\b|guna bangunan/i, text: /HAK\s+GUNA\s+BANGUNAN/i },
  { title: "Akta jual beli (AJB)", name: /\bajb\b|akta jual beli/i, text: /AKTA\s+JUAL\s+BELI/i },
  { title: "PBB", name: /\bpbb\b/i, text: /PAJAK\s+BUMI\s+DAN\s+BANGUNAN/i },
  { title: "SPT Tahunan", name: /\bspt\b/i, text: /SPT\s+TAHUNAN/i },
  { title: "Surat wasiat", name: /wasiat/i, text: /SURAT\s+WASIAT/i },
  { title: "Bank statement", name: /rekening koran|bank statement|e ?statement/i },
  { title: "Buku tabungan", name: /buku tabungan|passbook/i },
  { title: "Insurance policy", name: /\bpolis\b|insurance polic/i },
];

export type Guess = { title: string; category: Category };

function guess(rule: Rule | undefined): Guess | null {
  const category = rule ? categoryFor(rule.title) : null;
  return rule && category ? { title: rule.title, category } : null;
}

/** From a file name: "Akte kelahiran Gerald HQ.jpg" is an Akta kelahiran. */
export function kindFromName(fileName: string): Guess | null {
  const name = fileName.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_.\-+]+/g, " ");
  return guess(RULES.find((r) => r.name.test(name)));
}

/** From the words read off the pages: a KTP says KARTU TANDA PENDUDUK, or has a NIK and a blood type. */
export function kindFromText(text: string): Guess | null {
  return guess(RULES.find((r) => r.text?.test(text)));
}
