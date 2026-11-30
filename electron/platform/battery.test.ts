import { describe, expect, it } from "vitest";
import { parsePmset, parseWin32Battery } from "./battery";

describe("parsePmset", () => {
  it("reads a laptop running on its battery", () => {
    const text = `Now drawing from 'Battery Power'
 -InternalBattery-0 (id=25624675)\t62%; discharging; 3:12 remaining present: true`;
    expect(parsePmset(text)).toEqual({ onBattery: true, percent: 62 });
  });

  it("reads a plugged-in laptop", () => {
    const text = `Now drawing from 'AC Power'
 -InternalBattery-0 (id=25624675)\t100%; charged; 0:00 remaining present: true`;
    expect(parsePmset(text)).toEqual({ onBattery: false, percent: 100 });
  });

  it("finds no battery in a desktop Mac", () => {
    expect(parsePmset("Now drawing from 'AC Power'\n")).toBeUndefined();
  });

  it("ignores a connected UPS's percent", () => {
    const text = `Now drawing from 'AC Power'
 -CP1500PFCLCD (id=1234)\t100%; charging present: true`;
    expect(parsePmset(text)).toBeUndefined();
  });
});

describe("parseWin32Battery", () => {
  it("reads a discharging battery", () => {
    expect(parseWin32Battery("41 1\r\n")).toEqual({
      onBattery: true,
      percent: 41,
    });
  });

  it("counts charging and AC statuses as plugged in", () => {
    expect(parseWin32Battery("80 2")?.onBattery).toBe(false);
    expect(parseWin32Battery("80 6")?.onBattery).toBe(false);
  });

  it("finds no battery in a desktop PC", () => {
    expect(parseWin32Battery("\r\n")).toBeUndefined();
  });
});
