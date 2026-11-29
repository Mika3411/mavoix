import { afterEach, describe, expect, it, vi } from "vitest";
import { getAbbreviationSuggestions, insertAbbreviationSuggestion } from "./abbreviationSuggestions";
import { deleteAbbreviation, formatTextSmartWithSelection, upsertCustomAbbreviation } from "./textFormatting";

afterEach(() => vi.unstubAllGlobals());

describe("keyboard abbreviation suggestions", () => {
  it("filters the current prefix and puts exact matches first", () => {
    expect(getAbbreviationSuggestions("B", 1)?.entries.map(e => e.abbreviation)).toContain("bjr");
    expect(getAbbreviationSuggestions("Bj", 2)?.entries.map(e => e.abbreviation)).toEqual(["bjr"]);
    expect(getAbbreviationSuggestions("c", 1)?.entries[0].abbreviation).toBe("c");
  });

  it("does not suggest after separators, in addresses, selections or inside words", () => {
    for (const [text, start, end] of [["b ", 2, 2], ["a@b", 3, 3], ["bonjour", 1, 1], ["bj", 0, 2]] as const) {
      expect(getAbbreviationSuggestions(text, start, end)).toBeNull();
    }
  });

  it("expands a chosen abbreviation and preserves surrounding text and the cursor", () => {
    const previous = "Dire b demain";
    const insertion = insertAbbreviationSuggestion(previous, 6, 6, "bjr")!;
    const result = formatTextSmartWithSelection(insertion.text, insertion.cursor, insertion.cursor, { previousValue: previous });
    expect(result.text).toBe("Dire bonjour demain");
    expect(result.selectionStart).toBe("Dire bonjour ".length);
    expect(getAbbreviationSuggestions(result.text, result.selectionStart)?.entries ?? []).toEqual([]);
  });

  it("includes personal entries and excludes deleted entries", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    }});
    upsertCustomAbbreviation("btest", "besoin de repos");
    expect(getAbbreviationSuggestions("bt", 2)?.entries[0].abbreviation).toBe("btest");
    deleteAbbreviation("bjr");
    expect(getAbbreviationSuggestions("bj", 2)?.entries).toEqual([]);
    expect(insertAbbreviationSuggestion("bj", 2, 2, "bjr")).toBeNull();
  });
});
