import { expect, it, vi } from "vitest";
import { attachCaregiverPedalShortcut } from "./caregiverPedalShortcut";

function press(target: EventTarget, key = "F13", options = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key, ...options });
  target.dispatchEvent(event);
  target.dispatchEvent(Object.assign(new Event("keyup"), { key }));
  return event;
}

it("sends one alert on F13, filters other keys and detaches cleanly", async () => {
  const target = new EventTarget();
  const send = vi.fn(async () => {});
  const detach = attachCaregiverPedalShortcut(target as unknown as Window, send);
  press(target, "a");
  press(target, "F13", { ctrlKey: true });
  press(target, "F13", { repeat: true });
  expect(press(target).defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  detach();
  press(target);
  expect(send).toHaveBeenCalledTimes(1);
});

it("routes exact three-modifier chords separately from the selected-auxiliary legacy key", async () => {
  const target = new EventTarget(); let time = 0;
  const selected = vi.fn(async () => {}), assigned = vi.fn(async (_key: number) => {});
  const off = attachCaregiverPedalShortcut(target as unknown as Window, selected, () => time, assigned);
  const chord = { ctrlKey: true, altKey: true, shiftKey: true };
  press(target, "F1", chord);
  await vi.waitFor(() => expect(assigned).toHaveBeenCalledWith(1));
  time = 2000; press(target, "F2", chord);
  await vi.waitFor(() => expect(assigned).toHaveBeenCalledWith(2));
  for (const options of [{ ...chord, ctrlKey: false }, { ...chord, shiftKey: false }, { ...chord, altKey: false }, { ...chord, metaKey: true }, { ...chord, isComposing: true }]) {
    time += 2000; expect(press(target, "F3", options).defaultPrevented).toBe(false);
  }
  press(target, "F12", chord); press(target, "F25", chord);
  expect(assigned).toHaveBeenCalledTimes(2); expect(selected).not.toHaveBeenCalled(); off();
});

it("suppresses held keys, duplicate desktop delivery and callbacks after detach", async () => {
  const target = new EventTarget(); let time = 0; let nativePress: (key: number) => void = () => {};
  const send = vi.fn(async () => {}), unsubscribe = vi.fn();
  const off = attachCaregiverPedalShortcut(target as unknown as Window, send, () => time, send, {
    onPedalPress: callback => { nativePress = callback; return unsubscribe; },
  });
  const event = () => Object.assign(new Event("keydown", { cancelable: true }), { key: "F1", ctrlKey: true, altKey: true, shiftKey: true });
  target.dispatchEvent(event()); nativePress(1);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  time = 5000; target.dispatchEvent(event()); expect(send).toHaveBeenCalledTimes(1);
  target.dispatchEvent(Object.assign(new Event("keyup"), { key: "F1" }));
  target.dispatchEvent(event()); await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  off(); time = 10000; nativePress(1); expect(unsubscribe).toHaveBeenCalledOnce(); expect(send).toHaveBeenCalledTimes(2);
});

it("prevents duplicate alerts while sending and during pedal bounce", async () => {
  const target = new EventTarget();
  let time = 0;
  let finish!: () => void;
  const send = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const detach = attachCaregiverPedalShortcut(target as unknown as Window, send, () => time);
  press(target);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  time = 2000;
  press(target);
  expect(send).toHaveBeenCalledTimes(1);
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  press(target);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  time = 2100;
  press(target);
  expect(send).toHaveBeenCalledTimes(2);
  detach();
});
