import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
const require = createRequire(import.meta.url);
const { parseBindings, createShortcutRegistry } = require("../../../electron/pedal-shortcuts.cjs");
const entry = (key = 1, channel = "test-channel") => ({ id: channel, name: "Auxiliaire", pedalKey: key, link: `https://mavoix.onrender.com/aidant-alerte?channel=${channel}&key=abcdefghijklmnopqrstuv` });
it("reads the programmer's explicit mapping, validates origin and rejects ambiguity", () => {
  expect(parseBindings({ status: "present", entries: [entry(7)] }).targets[0]).toMatchObject({ pedalKey: 7, channel: "test-channel", enabled: true });
  expect(() => parseBindings({ status: "present", entries: [entry(), entry(1, "other")] })).toThrow();
  expect(() => parseBindings({ status: "present", entries: [{ ...entry(), link: entry().link.replace("mavoix.onrender.com", "example.com") }] })).toThrow();
  expect(() => parseBindings({ status: "error" })).toThrow();
  expect(parseBindings({ status: "absent" }).targets).toEqual([]);
});
it("keeps suppressing native auto-repeat throughout a long hold", () => {
  let time=0, callback=()=>{}; const onPress=vi.fn();
  const registry=createShortcutRegistry({register:(_key: string,fn:()=>void)=>{callback=fn;return true;},unregister:()=>{}},onPress,()=>time);
  registry.update([1]); callback();
  for (time=1000;time<=10000;time+=100) callback();
  expect(onPress).toHaveBeenCalledTimes(1);
  time=12000; callback(); expect(onPress).toHaveBeenCalledTimes(2);
});
it("registers only assigned keys, reports conflicts and unregisters removed keys", () => {
  const callbacks = new Map<string, () => void>(); const onPress = vi.fn();
  const native = { register: vi.fn((key, callback) => { if (key.endsWith("F2")) return false; callbacks.set(key, callback); return true; }), unregister: vi.fn() };
  const registry = createShortcutRegistry(native, onPress);
  expect(registry.update([1, 2, 12, 25, "3"]).failed).toEqual([2]);
  callbacks.get("Control+Alt+Shift+F1")!(); expect(onPress).toHaveBeenCalledWith(1);
  registry.update([3]); expect(native.unregister).toHaveBeenCalledWith("Control+Alt+Shift+F1");
  registry.clear(); expect(native.unregister).toHaveBeenCalledWith("Control+Alt+Shift+F3");
});
