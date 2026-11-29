import type { CaregiverAlertLink } from "../../shared/types";

export const PEDAL_FUNCTION_KEYS = Array.from({ length: 24 }, (_, i) => i + 1).filter(n => n !== 12);
export function isPedalFunctionKey(value: unknown): value is number {
  return typeof value === "number" && PEDAL_FUNCTION_KEYS.includes(value);
}

// Keys belong to recipients, never to the current display order. Reserved keys
// include deleted recipients so an old pedal cannot call someone else silently.
export function assignCaregiverPedalKeys<T extends { pedalKey?: number }>(links: T[], reserved: number[] = []) {
  const used = new Set((Array.isArray(reserved) ? reserved : []).filter(isPedalFunctionKey));
  links.forEach(link => { if (isPedalFunctionKey(link.pedalKey)) used.add(link.pedalKey); });
  const assigned = links.map(link => {
    if (link.pedalKey !== undefined) return { ...link, pedalKey: isPedalFunctionKey(link.pedalKey) ? link.pedalKey : 0 };
    const pedalKey = PEDAL_FUNCTION_KEYS.find(key => !used.has(key)) || 0;
    if (pedalKey) used.add(pedalKey);
    return { ...link, pedalKey };
  });
  return { links: assigned, reserved: [...used].sort((a, b) => a - b) };
}

export function resolveCaregiverPedalTarget<T extends Pick<CaregiverAlertLink, "pedalKey" | "enabled">>(links: T[], key: number): T | null {
  if (!isPedalFunctionKey(key)) return null;
  const matching = links.filter(link => link.pedalKey === key);
  return matching.length === 1 && matching[0].enabled ? matching[0] : null;
}

export function appendCaregiverPedalKey(url: URL, key?: number) {
  if (typeof key === "number") url.searchParams.set("pedalKey", String(isPedalFunctionKey(key) ? key : 0));
}
