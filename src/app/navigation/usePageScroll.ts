import { useLayoutEffect, useRef } from "react";
import { readScrollPosition, readStoredValue, writeStoredValue } from "../../shared/browserStorage";

export default function usePageScroll(location: string) {
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const key = `maVoixScroll:${location}`;
    content.scrollTop = readStoredValue("session", key, 0, readScrollPosition);
    const savePosition = () => writeStoredValue("session", key, content.scrollTop);
    content.addEventListener("scroll", savePosition, { passive: true });
    window.addEventListener("pagehide", savePosition);
    return () => {
      content.removeEventListener("scroll", savePosition);
      window.removeEventListener("pagehide", savePosition);
    };
  }, [location]);

  return contentRef;
}
