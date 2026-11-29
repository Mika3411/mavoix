import { useCallback, useRef, useState } from "react";
import { readStoredValue, writeStoredValue, type StorageArea } from "./browserStorage";
import type { StateSetter } from "./types";

// Each call uses a fixed key for its lifetime. Save in the event handler so a
// refresh immediately after typing cannot race a delayed effect or debounce.
export default function useStoredState<T>(
  area: StorageArea, key: string, initialValue: T, decode: (value: unknown) => T
): [T, StateSetter<T>, boolean] {
  const [value, setValue] = useState(() => readStoredValue(area, key, initialValue, decode));
  const latestValue = useRef(value);
  const [saveFailed, setSaveFailed] = useState(false);

  const updateValue: StateSetter<T> = useCallback((update) => {
    const next = typeof update === "function"
      ? (update as (previous: T) => T)(latestValue.current)
      : update;
    latestValue.current = next;
    setSaveFailed(!writeStoredValue(area, key, next));
    setValue(next);
  }, [area, key]);

  return [value, updateValue, saveFailed];
}
