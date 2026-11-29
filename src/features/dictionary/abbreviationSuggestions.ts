import { normalizeAbbreviationKey, readAbbreviationEntries } from "./textFormatting";

export function getAbbreviationSuggestions(text: string, start: number, end = start) {
  if (start !== end || start < 0 || start > text.length) return null;
  // Suggest only at a word end, never inside an address or an existing word.
  if (text[start] && !/[\s,;:.!?)\]}]/.test(text[start])) return null;
  const match = text.slice(0, start).match(/(?:^|[\s({\[])([a-zA-ZÀ-ÿ]+)$/);
  if (!match) return null;
  const prefix = normalizeAbbreviationKey(match[1]);
  const entries = readAbbreviationEntries()
    .filter((entry) => entry.abbreviation.startsWith(prefix))
    .sort((a, b) => Number(b.abbreviation === prefix) - Number(a.abbreviation === prefix)
      || a.abbreviation.localeCompare(b.abbreviation, "fr"));
  return { start: start - match[1].length, end: start, entries };
}

export function insertAbbreviationSuggestion(
  text: string, start: number, end: number, abbreviation: string
) {
  const suggestions = getAbbreviationSuggestions(text, start, end);
  const entry = suggestions?.entries.find((entry) => entry.abbreviation === abbreviation);
  if (!suggestions || !entry) return null;
  const insertion = `${entry.expansion} `;
  // Reuse an existing space so the caret ends up after exactly one separator.
  const suffixStart = text[start] === " " ? start + 1 : start;
  return {
    text: text.slice(0, suggestions.start) + insertion + text.slice(suffixStart),
    cursor: suggestions.start + insertion.length,
  };
}
