import { describe, expect, test } from "vitest";

import { DOCUMENT_KINDS } from "./document-kinds";
import { fieldsFor, fixDigits, GENERIC_FIELDS, indonesianDate, KIND_FIELDS, nikFacts, readKind, wordsToNumber } from "./document-fields";

describe("every paper in the list has its own fields", () => {
  const names = Object.values(DOCUMENT_KINDS).flat();

  test("each name in the dropdown has a field list, and each field list a name", () => {
    expect(Object.keys(KIND_FIELDS).sort()).toEqual([...names].sort());
  });

  test("no field appears twice in one paper, and the original's whereabouts always closes it", () => {
    for (const name of names) {
      const keys = fieldsFor(name).map((f) => f.key);
      expect(new Set(keys).size, name).toBe(keys.length);
      expect(keys.at(-1), name).toBe("original_location_note");
    }
  });

  test("a name nobody listed gets the generic fields", () => {
    expect(fieldsFor("Villa rental 2026").slice(0, -1)).toEqual(GENERIC_FIELDS);
    expect(fieldsFor("ktp").map((f) => f.label)).toContain("Agama");
  });
});

describe("a NIK holds a birth date and a sex", () => {
  const today = new Date("2026-12-01T00:00:00Z");

  test("a man's: the day as it is", () => {
    expect(nikFacts("3275011708900001", today)).toEqual({ birthDate: "1990-08-17", sex: "LAKI-LAKI" });
  });

  test("a woman's: forty added to the day", () => {
    expect(nikFacts("3275016406910002", today)).toEqual({ birthDate: "1991-06-24", sex: "PEREMPUAN" });
  });

  test("a child born this century", () => {
    expect(nikFacts("3275011208180003", today)?.birthDate).toBe("2018-08-12");
  });

  test("digits that are not a date are no NIK", () => {
    expect(nikFacts("3275019913900001", today)).toBeNull();
  });
});

describe("reading a KTP from what the camera saw", () => {
  // Fictional, and as messy as a phone photo reads: O for 0, odd colons.
  const text = `PROVINSI DKI JAKARTA
KOTA JAKARTA SELATAN
NIK : 31740164O6910002
Nama : SITI FIKTIF RAHAYU
Tempat/Tgl Lahir : BANDUNG, 24-06-1991
Jenis Kelamin : PEREMPUAN   Gol. Darah : O
Alamat : JL. CONTOH NO. 1
RT/RW : 001/002
Kel/Desa : KEBAYORAN
Kecamatan ; KEBAYORAN BARU
Agama : ISLAM
Status Perkawinan : KAWIN
Pekerjaan : KARYAWAN SWASTA
Kewarganegaraan : WNI
Berlaku Hingga : SEUMUR HIDUP`;

  const today = new Date("2026-12-01T00:00:00Z");
  const read = Object.fromEntries(readKind("KTP", text, today).map((p) => [p.field, p]));

  test("every line becomes its field", () => {
    expect(Object.fromEntries(Object.entries(read).map(([k, p]) => [k, p.value]))).toEqual({
      identifier: "3174016406910002",
      "detail.nama": "SITI FIKTIF RAHAYU",
      "detail.tempat_lahir": "BANDUNG",
      "detail.tanggal_lahir": "1991-06-24",
      "detail.jenis_kelamin": "PEREMPUAN",
      "detail.golongan_darah": "O",
      "detail.alamat": "JL. CONTOH NO. 1",
      "detail.rt_rw": "001/002",
      "detail.kel_desa": "KEBAYORAN",
      "detail.kecamatan": "KEBAYORAN BARU",
      "detail.kabupaten_kota": "KOTA JAKARTA SELATAN",
      "detail.provinsi": "DKI JAKARTA",
      "detail.agama": "ISLAM",
      "detail.status_perkawinan": "KAWIN",
      "detail.pekerjaan": "KARYAWAN SWASTA",
      "detail.kewarganegaraan": "WNI",
      "detail.berlaku_hingga": "SEUMUR HIDUP",
      // Not printed here, but a KTP is issued in the city at its top (D52).
      place_of_issue: "JAKARTA SELATAN",
    });
  });

  test("a NIK that agrees with the birth date and sex beside it is marked checked", () => {
    expect([read.identifier.verified, read["detail.tanggal_lahir"].verified, read["detail.jenis_kelamin"].verified]).toEqual([true, true, true]);
  });

  test("a NIK that disagrees is offered with a warning, not trusted", () => {
    const wrong = readKind("KTP", text.replace("24-06-1991", "25-06-1991"), today).find((p) => p.field === "identifier")!;
    expect(wrong.verified).toBe(false);
    expect(wrong.note).toMatch(/misread/);
  });

  test("a birth date and sex the photo lost are worked out from the NIK", () => {
    const bare = readKind("KTP", "NIK : 3275011708900001", today);
    expect(bare.find((p) => p.field === "detail.tanggal_lahir")).toMatchObject({ value: "1990-08-17", note: expect.stringMatching(/NIK/) });
    expect(bare.find((p) => p.field === "detail.jenis_kelamin")?.value).toBe("LAKI-LAKI");
  });
});

describe("reading a real phone photo's mistakes", () => {
  // Fictional values in the shape a real KTP photo read in: psm 1 first, then
  // psm 4 of the same page. The photo's own column (where and when the card was
  // issued) runs into the Pekerjaan line, and labels lose letters.
  const text = `PROVINSI JAWA TENGAH
KOTA CONTOHSARI
NIK : 3374011708900001
Nama : BUDI FIKTIF SANTOSO
Tempat/TgiLahir - MAGELANG, 17-08-1990
Jenis kelamin : LAKI-LAKI Gol. Darah O
Alamat - JL MAWAR 12
RTRW : 003/004
Kecamatan : CANDISARI
Agama : KRISTEN
Status Perkawinart KAWIN v
Pekerjaan : PEGAWAI NEGERI KOTA CONTOHSARI
mm_ . 05-03-2019
Hingga : SEUMUR HIDUP

Jeniskelamin — : LAKI-LAKI Gol. Darah O
Kewarganegaraan: WNI 05032019
Berlaku Hingga : SEUMUR HIDUP`;
  const read = Object.fromEntries(readKind("KTP", text, new Date("2026-12-01T00:00:00Z")).map((p) => [p.field, p.value]));

  test("misread labels still find their lines", () => {
    expect(read).toMatchObject({
      "detail.tempat_lahir": "MAGELANG",
      "detail.alamat": "JL MAWAR 12",
      "detail.rt_rw": "003/004",
      "detail.status_perkawinan": "KAWIN",
      "detail.kewarganegaraan": "WNI",
      "detail.berlaku_hingga": "SEUMUR HIDUP",
    });
  });

  test("the issuing city is split off the occupation, and the date under it is the issue date", () => {
    expect(read).toMatchObject({
      "detail.pekerjaan": "PEGAWAI NEGERI",
      place_of_issue: "KOTA CONTOHSARI",
      issued_on: "2019-03-05",
    });
  });
});

test("other Indonesian cards: numbers found by their labels, letters a camera confuses fixed", () => {
  expect(readKind("Kartu BPJS Kesehatan", "No. Kartu : 0001234S67890").find((p) => p.field === "identifier")?.value).toBe("0001234567890");
  expect(readKind("NPWP", "NPWP : 12.345.678.9-012.345").find((p) => p.field === "identifier")?.value).toBe("123456789012345");
  expect(readKind("SIM", "Berlaku s/d : 17-08-2029").find((p) => p.field === "expires_on")?.value).toBe("2029-08-17");
  expect(fixDigits("O1Il|SB")).toBe("0111158");
});

describe("a passport's page, as the reader sees it", () => {
  // Labels on one line, values under them, two columns at a time: what
  // Tesseract made of a made-up Indonesian passport.
  const PAGE = [
    "REPUBLIK INDONESIA",
    "Jenis / Type Kode Negara / Country Code No. Paspor / Passport No.",
    "IDN X1234567",
    "Nama Lengkap / Full Name",
    "SITI RAHAYU CONTOH",
    "Kewarganegaraan / Nationality Jenis Kelamin / Sex",
    "INDONESIA P/F",
    "Tanggal Lahir / Date Birth Tempat Lahir / Place Birth",
    "24 JUN 1991 BANDUNG",
    "Tanggal Pengeluaran / Date Issue Tanggal Habis Berlaku / Date Expiry",
    "15 MEI 2021 15 MEI 2031",
    "No. Register / Reg. No. Kantor yang Mengeluarkan / Issuing Office",
    "2A11JC1234-ABC JAKARTA SELATAN",
  ].join("\n");
  const read = Object.fromEntries(readKind("Passport", PAGE).map((p) => [p.field, p.value]));

  test("every field the page prints", () => {
    expect(read).toMatchObject({
      identifier: "X1234567",
      "detail.nama": "SITI RAHAYU CONTOH",
      "detail.kewarganegaraan": "INDONESIA",
      "detail.jenis_kelamin": "PEREMPUAN",
      "detail.tempat_lahir": "BANDUNG",
      "detail.tanggal_lahir": "1991-06-24",
      issued_on: "2021-05-15",
      expires_on: "2031-05-15",
      place_of_issue: "JAKARTA SELATAN",
    });
  });
});

describe("dates as Indonesian papers write them", () => {
  test("in figures, with a month name, and in words", () => {
    expect(indonesianDate("17-08-1990")).toBe("1990-08-17");
    expect(indonesianDate("15 MEI 2021")).toBe("2021-05-15");
    expect(indonesianDate("4 Agustus 2015")).toBe("2015-08-04");
    expect(indonesianDate("empat Februari tahun seribu sembilan ratus sembilan puluh")).toBe("1990-02-04");
    expect(indonesianDate("dua puluh tiga Desember tahun dua ribu dua puluh satu")).toBe("2021-12-23");
    expect(indonesianDate("31 FEB 2021")).toBeNull();
  });

  test("number words", () => {
    expect(wordsToNumber("sebelas")).toBe(11);
    expect(wordsToNumber("tujuh belas")).toBe(17);
    expect(wordsToNumber("dua ratus lima puluh")).toBe(250);
    expect(wordsToNumber("seribu sembilan ratus delapan puluh tujuh")).toBe(1987);
    expect(wordsToNumber("banyak")).toBeNull();
  });
});

describe("other papers", () => {
  test("a SIM's place of birth, blood type, sex and class, as its labels print them", () => {
    const sim = [
      "SIM A 9105-2406-123456",
      "2. Tempat & Tgl. Lahir : BANDUNG, 24-06-1991",
      "3. Gol. Darah - Jenis Kelamin : O - PEREMPUAN",
      "6. Diterbitkan Oleh : POLRES METRO JAKARTA SELATAN",
    ].join("\n");
    const read = Object.fromEntries(readKind("SIM", sim).map((p) => [p.field, p.value]));
    expect(read).toMatchObject({
      "detail.tempat_lahir": "BANDUNG",
      "detail.golongan_darah": "O",
      "detail.jenis_kelamin": "PEREMPUAN",
      "detail.golongan": "A",
      place_of_issue: "POLRES METRO JAKARTA SELATAN",
    });
  });

  test("an NPWP card's unlabelled name and address", () => {
    const card = "NPWP : 12.345.678.9-012.000\nSITI RAHAYU CONTOH\nNIK : 3174016406910002\nJL. CONTOH NO. 1 RT 001 RW 002";
    const read = Object.fromEntries(readKind("NPWP", card).map((p) => [p.field, p.value]));
    expect(read["detail.nama"]).toBe("SITI RAHAYU CONTOH");
    expect(read["detail.alamat"]).toBe("JL. CONTOH NO. 1 RT 001 RW 002");
  });

  test("an Akta kelahiran, which is a sentence", () => {
    const akta = [
      "KUTIPAN AKTA KELAHIRAN",
      "Berdasarkan Akta Kelahiran Nomor 3174-LT-01022015-0001",
      "bahwa di JAKARTA pada tanggal empat Februari tahun seribu",
      "sembilan ratus sembilan puluh telah lahir BUDI CONTOH, anak ke satu",
      "laki-laki dari ayah AHMAD CONTOH dan ibu SITI CONTOH",
    ].join("\n");
    const read = Object.fromEntries(readKind("Akta kelahiran", akta).map((p) => [p.field, p.value]));
    expect(read).toMatchObject({
      identifier: "3174-LT-01022015-0001",
      "detail.tempat_lahir": "JAKARTA",
      "detail.tanggal_lahir": "1990-02-04",
      "detail.nama": "BUDI CONTOH",
      "detail.nama_ayah": "AHMAD CONTOH",
      "detail.nama_ibu": "SITI CONTOH",
    });
  });

  test("a KTP's blood type left blank still reads as blank", () => {
    expect(readKind("KTP", "Gol. Darah : -\n").find((p) => p.field === "detail.golongan_darah")?.value).toBe("-");
  });
});

describe("what PaddleOCR's lines showed the rules were missing (D52)", () => {
  const read = (kind: string, text: string) => Object.fromEntries(readKind(kind, text).map((p) => [p.field, p.value]));

  test("a full-width colon reads as a colon", () => {
    expect(read("SIM", "Berlaku s/d ：24-06-2029")).toMatchObject({ expires_on: "2029-06-24" });
  });

  test("a SIM's blood type written against the sex, and its signing line as the issue date", () => {
    const sim = ["3. Gol. Darah - Jenis Kelamin : AB-LAKI-LAKI", "Berlaku s/d : 04-02-2028", "SURABAYA, 04-02-2023"].join("\n");
    expect(read("SIM", sim)).toMatchObject({ "detail.golongan_darah": "AB", issued_on: "2023-02-04", expires_on: "2028-02-04" });
  });

  test("a KK's two columns are two fields each", () => {
    const kk = [
      "Nama Kepala Keluarga : AHMAD CONTOH Kecamatan : KEBAYORAN BARU",
      "Alamat : JL. CONTOH NO. 1 Kabupaten/Kota : JAKARTA SELATAN",
      "Desa/Kelurahan : GANDARIA UTARA Provinsi :DKI JAKARTA",
    ].join("\n");
    expect(read("Kartu Keluarga (KK)", kk)).toMatchObject({
      "detail.kepala_keluarga": "AHMAD CONTOH",
      "detail.kecamatan": "KEBAYORAN BARU",
      "detail.alamat": "JL. CONTOH NO. 1",
      "detail.kabupaten_kota": "JAKARTA SELATAN",
      "detail.kel_desa": "GANDARIA UTARA",
      "detail.provinsi": "DKI JAKARTA",
    });
  });

  test("a KTP is issued in the city at its top, which is cut off the job it was read with", () => {
    const ktp = ["PROVINSI JAWA TIMUR", "KOTA SURABAYA", "Pekerjaan : PELAJAR/MAHASISWA SURABAYA", "03-09-2016"].join("\n");
    expect(read("KTP", ktp)).toMatchObject({ "detail.pekerjaan": "PELAJAR/MAHASISWA", place_of_issue: "SURABAYA", issued_on: "2016-09-03" });
  });

  test("a date joined to the Pekerjaan label is the issue date, not a job", () => {
    const got = read("KTP", "KOTA SURABAYA\nPekerjaan 03-09-2016\n");
    expect(got["detail.pekerjaan"]).toBeUndefined();
    expect(got.issued_on).toBe("2016-09-03");
  });

  test("an Akta's place and date of issue", () => {
    const akta = "Kutipan ini dikeluarkan di SEMARANG\npada tanggal 20-08-2015";
    expect(read("Akta kelahiran", akta)).toMatchObject({ place_of_issue: "SEMARANG", issued_on: "2015-08-20" });
  });

  test("a passport page's country code", () => {
    const page = "Jenis / Type Kode Negara / Country Code No. Paspor / Passport No.\nP IDN X1234567";
    expect(read("Passport", page)).toMatchObject({ issuer_country: "IDN", identifier: "X1234567" });
  });
});
