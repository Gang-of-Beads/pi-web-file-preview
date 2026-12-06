import { describe, expect, it } from "vitest";
import { extensionOf, fileKindOf, formatBytes } from "./fileKinds.js";

describe("file kinds", () => {
  it("are read from the extension, case-insensitively, with PI WEB's inline types drawn and the rest downloaded", () => {
    expect(fileKindOf("Shot.PNG")).toEqual({ kind: "image", inline: true, still: true });
    expect(fileKindOf("clip.mov")).toEqual({ kind: "video", inline: true, still: true });
    expect(fileKindOf("IMG_1.heic")).toEqual({ kind: "image", inline: false, still: true });
    expect(fileKindOf("logo.svg")).toEqual({ kind: "image", inline: true, still: false });
    expect(fileKindOf("notes.md").kind).toBe("text");
    expect(fileKindOf("build.tar.gz")).toEqual({ kind: "other", inline: false, still: false });
    expect(fileKindOf("Makefile").kind).toBe("other");
  });

  it("take the extension of the leaf only, and none from a dot file", () => {
    expect(extensionOf("/a.b/c")).toBe("");
    expect(extensionOf("C:\\x\\y.PDF")).toBe("pdf");
    expect(extensionOf(".env")).toBe("");
  });

  it("write sizes the way a person reads them", () => {
    expect([formatBytes(812), formatBytes(4300), formatBytes(13 * 1024 * 1024), formatBytes(-1)]).toEqual(["812 B", "4.2 KB", "13 MB", "?"]);
  });
});
