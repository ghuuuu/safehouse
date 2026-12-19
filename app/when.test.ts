import { describe, expect, it } from "vitest";

import { dayFirst, fromDayFirst } from "./when";

describe("dates are typed day first, as in Indonesia", () => {
  it("shows a stored date day first", () => {
    expect(dayFirst("2029-01-31")).toBe("31-01-2029");
  });

  it("reads what is typed day first, whatever the separator", () => {
    expect(fromDayFirst("31-01-2029")).toBe("2029-01-31");
    expect(fromDayFirst("31/1/2029")).toBe("2029-01-31");
    expect(fromDayFirst(" 5.7.1990 ")).toBe("1990-07-05");
    expect(fromDayFirst("05071990")).toBe("1990-07-05");
    expect(fromDayFirst("")).toBe("");
  });

  it("refuses what is not a date, rather than guessing the order", () => {
    expect(fromDayFirst("31-02-2029")).toBeNull();
    expect(fromDayFirst("01-13-2029")).toBeNull();
    expect(fromDayFirst("2029-01-31")).toBeNull();
    expect(fromDayFirst("31-01-29")).toBeNull();
  });
});
