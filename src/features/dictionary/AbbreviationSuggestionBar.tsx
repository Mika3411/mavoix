import React from "react";
import type { StyleMap } from "../../shared/types";
import { getAbbreviationSuggestions } from "./abbreviationSuggestions";

export function AbbreviationSuggestions({ text, selection, styles, onChoose, layout = "bar" }: {
  text: string;
  selection: { start: number; end: number };
  styles: StyleMap;
  onChoose: (abbreviation: string) => void;
  layout?: "bar" | "panel";
}) {
  const suggestions = getAbbreviationSuggestions(text, selection.start, selection.end);
  if (!suggestions?.entries.length) return null;
  return (
    <div role="group" aria-label="Abréviations" style={layout === "panel" ? {
      ...styles.card,
      display: "flex",
      flexWrap: "wrap",
      alignContent: "flex-start",
      gap: 8,
      padding: 14,
      minWidth: 0,
      maxHeight: 360,
      overflowY: "auto",
    } : { display: "flex", gap: 8, overflowX: "auto", minWidth: 0, paddingBottom: 4 }}>
      {suggestions.entries.map(({ abbreviation }) => (
        <button
          key={abbreviation}
          type="button"
          style={{ ...styles.secondaryButton, flex: "0 0 auto", minWidth: 64, minHeight: 48, padding: "8px 14px" }}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onChoose(abbreviation)}
        >
          {abbreviation}
        </button>
      ))}
    </div>
  );
}
