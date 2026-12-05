import { describe, expect, it } from "vitest";
import { clampActivationDelay, normalizeActivationSettings } from "./activationMode";

describe("activation settings", () => {
  it("defaults to normal click with a one second delay", () => {
    expect(normalizeActivationSettings(undefined)).toEqual({ mode: "click", delayMs: 1000 });
    expect(normalizeActivationSettings({ mode: "nope" })).toEqual({ mode: "click", delayMs: 1000 });
  });

  it("keeps the dwell (sans clic) mode", () => {
    expect(normalizeActivationSettings({ mode: "dwell", delayMs: 1500 })).toEqual({ mode: "dwell", delayMs: 1500 });
  });

  it("clamps and rounds the delay", () => {
    expect(clampActivationDelay(50)).toBe(300);
    expect(clampActivationDelay(99999)).toBe(5000);
    expect(clampActivationDelay(1234)).toBe(1200);
    expect(clampActivationDelay("abc")).toBe(1000);
  });
});
