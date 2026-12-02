import { describe, expect, test } from "vitest";

import { DOCUMENT_KINDS } from "./document-kinds";
import { fieldsFor, fixDigits, GENERIC_FIELDS, KIND_FIELDS, nikFacts, readKind } from "./document-fields";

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
