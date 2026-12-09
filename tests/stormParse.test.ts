import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  findTcwUrl,
  findWmoSysId,
  mergeTrack,
  parseBaseTime,
  parseCoord,
  parseTcw,
  parseWmoTrack,
  quadrantRadii,
  warningNumber,
  type ImdFixes,
  type WmoInforce,
  type WmoTc,
} from "@/lib/stormParse";

// Real feeds captured on 2026-12-09 while Kaani (06B) and Bertrand (05S) were both active.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const RSS = fixture("jtwc.rss");
const TCW = fixture("io0626.tcw");
const TCW_URL = "https://www.metoc.navy.mil/jtwc/products/io0626.tcw";
const INFORCE = JSON.parse(fixture("inforce.json")) as WmoInforce;
const WMO_TC = JSON.parse(fixture("tc_2026214.json")) as WmoTc;

const NM = 1.852;

describe("parseCoord", () => {
  it.each([
    ["014N", 1.4],
    ["0789E", 78.9],
    ["025S", -2.5],
    ["1000W", -100],
    ["000N", 0],
  ])("%s -> %d", (token, expected) => {
    expect(parseCoord(token)).toBeCloseTo(expected, 6);
  });
});

describe("parseBaseTime", () => {
  it("reads YYYYMMDDHH as UTC", () => {
    expect(new Date(parseBaseTime("2026120906")).toISOString()).toBe("2026-12-09T06:00:00.000Z");
  });

  it("handles month and year boundaries", () => {
    expect(new Date(parseBaseTime("2026123118")).toISOString()).toBe("2026-12-31T18:00:00.000Z");
    expect(new Date(parseBaseTime("2027010100")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("warningNumber", () => {
  it.each([
    ["004", "4"],
    ["005A", "5A"],
    ["012", "12"],
    ["000", "0"],
  ])("%s -> %s", (field, expected) => {
    expect(warningNumber(field)).toBe(expected);
  });
});

describe("quadrantRadii", () => {
  const line = "T024 011N 0762E 065 R064 000 NE QD 010 SE QD 010 SW QD 010 NW QD R050 020 NE QD 020 SE QD 020 SW QD 020 NW QD R034 070 NE QD 040 SE QD 050 SW QD 080 NW QD ";

  it("converts each threshold's quadrants from nautical miles to km", () => {
    expect(quadrantRadii(line, 34)).toEqual({ ne: 70 * NM, se: 40 * NM, sw: 50 * NM, nw: 80 * NM });
    expect(quadrantRadii(line, 50)).toEqual({ ne: 20 * NM, se: 20 * NM, sw: 20 * NM, nw: 20 * NM });
    expect(quadrantRadii(line, 64)).toEqual({ ne: 0, se: 10 * NM, sw: 10 * NM, nw: 10 * NM });
  });

  it("returns null when the threshold is absent or all quadrants are zero", () => {
    expect(quadrantRadii("T096 025N 0665E 030 ", 34)).toBeNull();
    expect(quadrantRadii("T000 014N 0789E 045 R064 000 NE QD 000 SE QD 000 SW QD 000 NW QD", 64)).toBeNull();
  });
});

describe("findTcwUrl", () => {
  it("finds the storm's .tcw link in the live feed", () => {
    expect(findTcwUrl(RSS, "KAANI")).toBe(TCW_URL);
    expect(findTcwUrl(RSS, "kaani")).toBe(TCW_URL);
  });

  it("does not pick up another basin's storm", () => {
    expect(findTcwUrl(RSS, "BERTRAND")).toBe("https://www.metoc.navy.mil/jtwc/products/sh0527.tcw");
  });

  it("returns null for a storm that is not in the feed", () => {
    expect(findTcwUrl(RSS, "NOSUCHSTORM")).toBeNull();
  });

  it("picks the right storm when two share one basin item", () => {
    const rss = `<item><description><![CDATA[
      <b>Tropical Cyclone 07A (Other) Warning #02</b>
      <li><a href='https://www.metoc.navy.mil/jtwc/products/io0726.tcw'>JMV 3.0 Data</a></li>
      <b>Tropical Cyclone 06B (Kaani) Warning #05</b>
      <li><a href='https://www.metoc.navy.mil/jtwc/products/io0626.tcw'>JMV 3.0 Data</a></li>
    ]]></description></item>`;
    expect(findTcwUrl(rss, "KAANI")).toBe(TCW_URL);
    expect(findTcwUrl(rss, "OTHER")).toBe("https://www.metoc.navy.mil/jtwc/products/io0726.tcw");
  });
});

describe("parseTcw", () => {
  const warning = parseTcw(TCW, "KAANI", TCW_URL)!;

  it("reads the header", () => {
    expect(warning.issued).toBe("2026-12-09T06:00:00.000Z");
    // A relocated warning is numbered "005A"; it must not come out as "NaN".
    expect(warning.warning).toBe("5A");
    expect(warning.motion).toEqual({ headingDeg: 195, speedKmh: 9 * 1.852 });
    expect(warning.url).toBe("https://www.metoc.navy.mil/jtwc/products/io0626web.txt");
  });

  it("reads every forecast point, the first as current", () => {
    expect(warning.points).toHaveLength(8);
    expect(warning.points.map((p) => p.kind)).toEqual(["current", ...Array(7).fill("forecast")]);
    expect(warning.points[0]).toMatchObject({ time: "2026-12-09T06:00:00.000Z", windKt: 45, pressure: null });
    expect(warning.points[0].lat).toBeCloseTo(1.4);
    expect(warning.points[0].lon).toBeCloseTo(78.9);
    expect(warning.points.at(-1)).toMatchObject({ time: "2026-12-13T06:00:00.000Z", windKt: 30, kind: "forecast" });
  });

  it("ignores the best-track history at the end of the file", () => {
    expect(warning.points.every((p) => Date.parse(p.time) >= Date.parse(warning.issued))).toBe(true);
  });

  it("reads wind radii for each threshold present", () => {
    // T000:1, T012:2, T024:3, T036:3, T048:2, T060:2, T072:1, T096:0
    expect(warning.radii).toHaveLength(14);
    expect(warning.radii.filter((r) => r.thresholdKt === 64)).toHaveLength(2);
    expect(warning.radii[0]).toMatchObject({ time: "2026-12-09T06:00:00.000Z", thresholdKt: 34 });
    expect(warning.radii[0].quadrantsKm).toEqual({ ne: 30 * NM, se: 35 * NM, sw: 65 * NM, nw: 90 * NM });
  });

  it("returns null for another storm's name or an empty file", () => {
    expect(parseTcw(TCW, "BERTRAND", TCW_URL)).toBeNull();
    expect(parseTcw("", "KAANI", TCW_URL)).toBeNull();
  });

  it("does not match a storm whose name only starts the same way", () => {
    expect(parseTcw(TCW, "KAA", TCW_URL)).toBeNull();
  });

  it("returns null when the header has no forecast lines", () => {
    expect(parseTcw("2026120906 06B KAANI      005 01 195 09 SATL 060\n", "KAANI", TCW_URL)).toBeNull();
  });
});

describe("WMO / IMD", () => {
  it("finds the storm's system id", () => {
    expect(findWmoSysId(INFORCE, "KAANI")).toBe("2026214");
    expect(findWmoSysId(INFORCE, "Bertrand")).toBe("2026212");
    expect(findWmoSysId(INFORCE, "NOSUCHSTORM")).toBeNull();
  });

  it("returns null when the expected columns are missing", () => {
    expect(findWmoSysId({ fields: ["id"], inforce: [["1"]] }, "KAANI")).toBeNull();
  });

  it("parses the track as past fixes", () => {
    const imd = parseWmoTrack(WMO_TC)!;
    expect(imd.fixes).toHaveLength(4);
    expect(imd.fixes.every((f) => f.kind === "past")).toBe(true);
    expect(imd.fixes[0]).toEqual({ time: "2026-12-08T12:00:00.000Z", lat: 3.3, lon: 80.5, windKt: 35, pressure: null, kind: "past" });
    expect(imd.fixes[1].pressure).toBe(996);
    expect(imd.category).toBe("Cyclonic Storm");
    expect(imd.issued).toBe("2026-12-09T06:00:00.000Z");
  });

  it("returns null for an empty track", () => {
    expect(parseWmoTrack({ track: [] })).toBeNull();
  });
});

describe("mergeTrack", () => {
  const imd = parseWmoTrack(WMO_TC)!;
  const jtwc = parseTcw(TCW, "KAANI", TCW_URL)!;

  it("returns null with no data", () => {
    expect(mergeTrack(null, null)).toBeNull();
  });

  it("uses JTWC for the current position when it is at least as new as IMD", () => {
    const merged = mergeTrack(imd, jtwc)!;
    expect(merged.useJtwc).toBe(true);
    expect(merged.current).toMatchObject({ source: "JTWC", time: "2026-12-09T06:00:00.000Z" });
    // Three IMD fixes before 06Z, then the eight JTWC points.
    expect(merged.track).toHaveLength(11);
    expect(merged.track.slice(0, 3).every((p) => p.kind === "past")).toBe(true);
    expect(merged.track.filter((p) => p.kind === "current")).toHaveLength(1);
  });

  it("uses IMD when its fix is newer, keeping only later JTWC forecast points", () => {
    const later: ImdFixes = {
      ...imd,
      fixes: [...imd.fixes, { time: "2026-12-09T12:00:00.000Z", lat: 2.2, lon: 78.2, windKt: 50, pressure: 992, kind: "past" }],
    };
    const merged = mergeTrack(later, jtwc)!;
    expect(merged.useJtwc).toBe(false);
    expect(merged.current).toMatchObject({ source: "IMD", kind: "current", time: "2026-12-09T12:00:00.000Z" });
    // Five IMD fixes, then JTWC forecasts from 18Z on (T012 to T096).
    expect(merged.track).toHaveLength(12);
    expect(merged.track[5].time).toBe("2026-12-09T18:00:00.000Z");
    expect(merged.track.filter((p) => p.kind === "current")).toHaveLength(1);
  });

  it("works with only one source", () => {
    expect(mergeTrack(imd, null)).toMatchObject({ useJtwc: false, current: { source: "IMD" } });
    expect(mergeTrack(imd, null)!.track).toHaveLength(4);
    expect(mergeTrack(null, jtwc)).toMatchObject({ useJtwc: true, current: { source: "JTWC" } });
    expect(mergeTrack(null, jtwc)!.track).toHaveLength(8);
  });

  it("does not mutate its inputs", () => {
    const before = JSON.stringify(imd);
    mergeTrack(imd, null);
    expect(JSON.stringify(imd)).toBe(before);
  });
});
