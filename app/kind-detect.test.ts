/** Guessing what a paper is from its file name, then from its text. All names and text are made up. */

import { describe, expect, test } from "vitest";

import { kindFromName, kindFromText } from "./kind-detect";

describe("from the file name", () => {
  test.each([
    ["Akte kelahiran Budi HQ.jpg", "Akta kelahiran", "personal"],
    ["Kartu Keluarga HQ.tif", "Kartu Keluarga (KK)", "personal"],
    ["NPWP Budi.png", "NPWP", "personal"],
    ["Passport Budi 2024.jpg", "Passport", "personal"],
    ["SIM Budi.jpg", "SIM", "personal"],
    ["SIM_A_budi.jpeg", "SIM", "personal"],
    ["e-KTP siti.pdf", "KTP", "personal"],
    ["scan bpjs kesehatan.pdf", "Kartu BPJS Kesehatan", "medical"],
    ["STNK avanza.jpg", "STNK", "legal"],
    ["npwp badan PT Contoh.pdf", "NPWP badan", "business"],
  ])("%s is a %s", (name, title, category) => {
    expect(kindFromName(name)).toEqual({ title, category });
  });

  test("a name that says nothing guesses nothing, and a word inside a word is not a match", () => {
    expect(kindFromName("IMG_20240101_1234.jpg")).toBeNull();
    expect(kindFromName("simulation notes.pdf")).toBeNull();
    expect(kindFromName("kkb tagihan.pdf")).toBeNull();
  });
});

describe("from the text on the page", () => {
  test("a KTP by its heading, or by its NIK and blood type", () => {
    expect(kindFromText("PROVINSI DKI JAKARTA\nKARTU TANDA PENDUDUK")?.title).toBe("KTP");
    expect(kindFromText("PROVINSI JAWA TIMUR\nNIK : 3174016406910002\nNama : SITI\nGol. Darah : O")?.title).toBe("KTP");
  });

  test("a KK mentions NIKs too, and is still a KK", () => {
    expect(kindFromText("KARTU KELUARGA\nNo. 3174010101010001\nNIK 3174016406910002")?.title).toBe("Kartu Keluarga (KK)");
  });

  test("a passport by its machine-readable line", () => {
    expect(kindFromText("some noise\nP<IDNCONTOH<<SITI<<<<<<<<<<")?.title).toBe("Passport");
  });

  test("text that names nothing guesses nothing", () => {
    expect(kindFromText("Terima kasih atas pembayaran Anda")).toBeNull();
  });
});
