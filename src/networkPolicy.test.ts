import { describe, expect, it } from "vitest";
import { fileKindOf } from "./fileKinds.js";
import { classifyConnection, DEFAULT_SETTINGS, parseSettings, planFor, SMALL_BYTES, tierFor } from "./networkPolicy.js";

const MB = 1024 * 1024;
const plan = (name: string, size: number, tier: "unmetered" | "metered" = "metered") => planFor({ size, ...fileKindOf(name) }, DEFAULT_SETTINGS[tier]);

describe("reading the network", () => {
  it("knows Wi-Fi and cellular where the browser says, and treats data saver and 2G as cellular", () => {
    expect(classifyConnection({ type: "wifi" })).toBe("unmetered");
    expect(classifyConnection({ type: "ethernet" })).toBe("unmetered");
    expect(classifyConnection({ type: "cellular" })).toBe("metered");
    expect(classifyConnection({ type: "wifi", saveData: true })).toBe("metered");
    expect(classifyConnection({ effectiveType: "2g" })).toBe("metered");
  });

  it("says unknown where the browser says nothing, and the reader decides what that counts as", () => {
    expect(classifyConnection(undefined)).toBe("unknown");
    expect(classifyConnection({ effectiveType: "4g" })).toBe("unknown");
    expect(tierFor("unknown", DEFAULT_SETTINGS, true)).toBe("metered");
    expect(tierFor("unknown", DEFAULT_SETTINGS, false)).toBe("unmetered");
    expect(tierFor("unknown", { ...DEFAULT_SETTINGS, unknownAs: "unmetered" }, true)).toBe("unmetered");
    expect(tierFor("metered", { ...DEFAULT_SETTINGS, unknownAs: "unmetered" }, false)).toBe("metered");
  });
});

describe("stored settings", () => {
  it("keep every good field and replace only the wrong ones with their defaults", () => {
    const parsed = parseSettings({ metered: { images: "full", videos: "sideways", autoLimitMB: -3 }, unknownAs: "metered" });
    expect(parsed.metered).toEqual({ ...DEFAULT_SETTINGS.metered, images: "full" });
    expect(parsed.unknownAs).toBe("metered");
    expect(parsed.unmetered).toEqual(DEFAULT_SETTINGS.unmetered);
    expect(parseSettings("nonsense")).toEqual(DEFAULT_SETTINGS);
  });
});

describe("what loads by itself", () => {
  it("on cellular: a photo's thumbnail, the photo on tap, unless the photo is smaller than a thumbnail would cost", () => {
    expect(plan("shot.png", 3 * MB)).toEqual({ show: "still" });
    expect(plan("icon.png", SMALL_BYTES)).toEqual({ show: "original" });
    expect(plan("logo.svg", 300 * 1024)).toEqual({ show: "tap" });
  });

  it("on Wi-Fi: the photo up to the size limit, its thumbnail beyond", () => {
    expect(plan("shot.png", 3 * MB, "unmetered")).toEqual({ show: "original" });
    expect(plan("poster.png", 40 * MB, "unmetered")).toEqual({ show: "still" });
  });

  it("a video: cover only on cellular, the player reading its start on Wi-Fi whatever its size", () => {
    expect(plan("demo.mp4", 900 * MB)).toEqual({ show: "still" });
    expect(plan("demo.mp4", 900 * MB, "unmetered")).toEqual({ show: "original", preload: "metadata" });
    expect(planFor({ size: 1, ...fileKindOf("a.mp4") }, { ...DEFAULT_SETTINGS.metered, videos: "tap" })).toEqual({ show: "tap" });
  });

  it("a type the browser cannot play gets its still where one can be made, and a key where not", () => {
    expect(plan("clip.avi", 10 * MB, "unmetered")).toEqual({ show: "still" });
    expect(plan("photo.heic", 4 * MB, "unmetered")).toEqual({ show: "still" });
    expect(plan("archive.zip", 10)).toEqual({ show: "tap" });
  });

  it("audio always draws its player, reading nothing on cellular until played", () => {
    expect(plan("talk.mp3", 30 * MB)).toEqual({ show: "original", preload: "none" });
    expect(plan("talk.mp3", 30 * MB, "unmetered")).toEqual({ show: "original", preload: "metadata" });
  });

  it("PDFs and pages open in place only within the limit, and text shows by default everywhere", () => {
    expect(plan("spec.pdf", 2 * MB)).toEqual({ show: "tap" });
    expect(plan("spec.pdf", 2 * MB, "unmetered")).toEqual({ show: "original" });
    expect(plan("spec.pdf", 200 * MB, "unmetered")).toEqual({ show: "tap" });
    expect(plan("report.html", 10 * 1024, "unmetered")).toEqual({ show: "original" });
    expect(plan("server.log", 50 * MB)).toEqual({ show: "original" });
  });
});
