import { describe, expect, it } from "vitest";
import {
  linkedFileOnDisk,
  msysToWindows,
  normalizeWindowsDrivePath,
  slashDriveToWindows,
} from "./msys-path";

const temp = "C:\\Users\\lubom\\AppData\\Local\\Temp";

describe("msysToWindows", () => {
  it("puts /tmp in the user's temp folder", () => {
    expect(msysToWindows("/tmp/sheet_ab.png", temp)).toBe(
      `${temp}\\sheet_ab.png`,
    );

    expect(msysToWindows("/tmp/renders/a b.mp4", temp)).toBe(
      `${temp}\\renders\\a b.mp4`,
    );
  });

  it("reads a one-letter folder as a drive", () => {
    expect(msysToWindows("/c/Users/lubom/shot.png", temp)).toBe(
      "C:\\Users\\lubom\\shot.png",
    );

    expect(msysToWindows("/d/x.png", temp)).toBe("D:\\x.png");
  });

  it("leaves other paths alone", () => {
    expect(msysToWindows("C:\\Users\\shot.png", temp)).toBeNull();
    expect(msysToWindows("/tmpfiles/shot.png", temp)).toBeNull();
    expect(msysToWindows("/usr/share/shot.png", temp)).toBeNull();
    expect(msysToWindows("/Users/lubom/shot.png", temp)).toBeNull();
  });
});

describe("slashDriveToWindows", () => {
  it("strips a leading slash before a Windows drive letter", () => {
    expect(slashDriveToWindows("/C:/Users/lubom/shot.png")).toBe(
      "C:\\Users\\lubom\\shot.png",
    );

    expect(slashDriveToWindows("/d:/renders/a b.png")).toBe(
      "D:\\renders\\a b.png",
    );

    expect(slashDriveToWindows("/C:\\Users\\lubom\\shot.png")).toBe(
      "C:\\Users\\lubom\\shot.png",
    );

    expect(slashDriveToWindows("/C:/")).toBe("C:\\");
  });

  it("leaves non-drive and bare-drive paths alone", () => {
    expect(slashDriveToWindows("C:\\Users\\shot.png")).toBeNull();
    expect(slashDriveToWindows("/c/Users/shot.png")).toBeNull();
    expect(slashDriveToWindows("/C:")).toBeNull();
    expect(slashDriveToWindows("/Users/lubom/shot.png")).toBeNull();
  });
});

describe("normalizeWindowsDrivePath", () => {
  it("normalizes leading-slash drive paths only on Windows", () => {
    expect(
      normalizeWindowsDrivePath("/C:/Users/lubom/shot.png", "win32"),
    ).toBe("C:\\Users\\lubom\\shot.png");

    expect(
      normalizeWindowsDrivePath("/C:/Users/lubom/shot.png", "darwin"),
    ).toBe("/C:/Users/lubom/shot.png");

    expect(
      normalizeWindowsDrivePath("/C:/Users/lubom/shot.png", "linux"),
    ).toBe("/C:/Users/lubom/shot.png");
  });
});

describe("linkedFileOnDisk", () => {
  it("translates leading-slash drive paths on Windows", async () => {
    const raw = "/C:/Users/lubom/shot.png";
    expect(await linkedFileOnDisk(raw)).toBe(
      process.platform === "win32" ? "C:\\Users\\lubom\\shot.png" : raw,
    );
  });
});
