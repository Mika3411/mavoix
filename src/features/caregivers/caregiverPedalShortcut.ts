import { isPedalFunctionKey } from "./caregiverPedalBindings";

export function caregiverPedalKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "isComposing">) {
  if (!event.ctrlKey || !event.altKey || !event.shiftKey || event.metaKey || event.isComposing) return null;
  const match = /^F([1-9]|1\d|2[0-4])$/.exec(event.key);
  const number = match ? Number(match[1]) : 0;
  return isPedalFunctionKey(number) ? number : null;
}

export function attachCaregiverPedalShortcut(
  target: Pick<Window, "addEventListener" | "removeEventListener">,
  sendAlert: () => Promise<void>,
  now = () => Date.now(),
  sendAssignedAlert?: (functionKey: number) => Promise<void>,
  desktop?: Pick<NonNullable<Window["maVoixDesktopApp"]>, "onPedalPress">
) {
  let sending = false;
  let lastPress = -Infinity;
  let detached = false;
  const held = new Set<string>();
  const dispatch = (action: () => Promise<void>) => {
    if (detached || sending || now() - lastPress < 1000) return;
    lastPress = now(); sending = true;
    void Promise.resolve().then(() => { if (!detached) return action(); }).catch(() => {
      // The alert action reports network errors in Ma Voix.
    }).finally(() => { sending = false; });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const assigned = caregiverPedalKey(event);
    const legacy = event.key === "F13" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && !event.isComposing;
    if (!legacy && (assigned === null || !sendAssignedAlert)) return;
    event.preventDefault();
    if (event.repeat || held.has(event.key)) return;
    held.add(event.key);
    dispatch(() => assigned === null ? sendAlert() : sendAssignedAlert!(assigned));
  };
  const onKeyUp = (event: KeyboardEvent) => { held.delete(event.key); };
  const onBlur = () => held.clear();
  target.addEventListener("keydown", onKeyDown as EventListener, true);
  target.addEventListener("keyup", onKeyUp as EventListener, true);
  target.addEventListener("blur", onBlur as EventListener);
  const offDesktop = desktop?.onPedalPress?.(key => {
    if (sendAssignedAlert && isPedalFunctionKey(key)) dispatch(() => sendAssignedAlert(key));
  });
  return () => {
    detached = true;
    target.removeEventListener("keydown", onKeyDown as EventListener, true);
    target.removeEventListener("keyup", onKeyUp as EventListener, true);
    target.removeEventListener("blur", onBlur as EventListener);
    offDesktop?.();
  };
}
