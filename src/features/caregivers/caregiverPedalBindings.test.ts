import { expect, it } from "vitest";
import { assignCaregiverPedalKeys, resolveCaregiverPedalTarget, appendCaregiverPedalKey, PEDAL_FUNCTION_KEYS } from "./caregiverPedalBindings";
import { ensureCaregiverAlertLinks } from "./caregiverLinks";

it("assigns once, persists through reorder and never recycles a deleted recipient", () => {
  const first = assignCaregiverPedalKeys([{ id: "a" }, { id: "b" }] as { id: string; pedalKey?: number }[]);
  expect(first.links.map(l => l.pedalKey)).toEqual([1, 2]);
  const second = assignCaregiverPedalKeys<{ id: string; pedalKey?: number }>([first.links[1], { id: "c" }], first.reserved);
  expect(second.links.map(l => l.pedalKey)).toEqual([2, 3]);
  expect(assignCaregiverPedalKeys(JSON.parse(JSON.stringify(second.links)).reverse(), second.reserved).links.map(l => l.pedalKey)).toEqual([3, 2]);
});
it("refuses unknown, disabled, reserved and ambiguous assignments without fallback", () => {
  const targets = [{ id: "a", pedalKey: 1, enabled: true }, { id: "b", pedalKey: 2, enabled: false }];
  expect(resolveCaregiverPedalTarget(targets, 1)?.id).toBe("a");
  for (const key of [2, 3, 12, 25]) expect(resolveCaregiverPedalTarget(targets, key)).toBeNull();
  expect(resolveCaregiverPedalTarget([...targets, { ...targets[0], enabled: false }], 1)).toBeNull();
});
it("never wraps on capacity exhaustion and preserves the complete URL", () => {
  const full = assignCaregiverPedalKeys(Array.from({ length: 24 }, () => ({})));
  expect(full.links.slice(0, 23).map(l => l.pedalKey)).toEqual(PEDAL_FUNCTION_KEYS);
  expect(full.links[23].pedalKey).toBe(0);
  const url = new URL("https://mavoix.onrender.com/aidant-alerte?channel=test-channel&key=abcdefghijklmnopqrstuv");
  appendCaregiverPedalKey(url, 2);
  expect(url.searchParams.get("pedalKey")).toBe("2"); expect(url.searchParams.get("key")).toBe("abcdefghijklmnopqrstuv");
});
it("normalization preserves explicit assignments and revoked slots", () => {
  const links = ensureCaregiverAlertLinks([{ id: "b", channel: "test-b", pedalKey: 7 }, { id: "new", channel: "test-new" }], "profile", [1, 2, 3]);
  expect(links.map(l => l.pedalKey)).toEqual([7, 4]);
});
