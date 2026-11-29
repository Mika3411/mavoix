import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import TalkTabs from "./TalkTabs";
import { createTalkTabs, readTalkTabs, updateTalkTabs } from "./talkTabsState";
import type { TalkTabsState } from "./talkTabsState";

function renderTabs(state: TalkTabsState) {
  return renderToStaticMarkup(
    <TalkTabs styles={{}} {...state} onAdd={() => {}} onSelect={() => {}} onClose={() => {}} />,
  );
}

function visibleLabels(markup: string) {
  return Array.from(markup.matchAll(/role="tab"[^>]*>([^<]+)<\/button>/g), (match) => match[1]);
}

describe("talk tab labels", () => {
  it("reuses the displayed number 2 after repeated closing and reopening", () => {
    let state = createTalkTabs();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      state = updateTalkTabs(state, { type: "add" });
      const markup = renderTabs(state);
      expect(visibleLabels(markup)).toEqual(["Texte 1", "Texte 2"]);
      expect(markup).toContain('aria-label="Fermer l’onglet Texte 2"');
      expect(markup).toContain('title="Fermer l’onglet ouvert : Texte 2"');
      state = updateTalkTabs(state, { type: "close", id: state.activeTabId });
    }
  });

  it("renumbers restored tabs with gaps while preserving identities and drafts", () => {
    const state = readTalkTabs({
      profile: {
        tabs: [{ id: 4, text: "Premier brouillon" }, { id: 9, text: "Deuxième brouillon" }],
        activeTabId: 9,
        nextId: 10,
      },
    }).profile;
    const markup = renderTabs(state);
    expect(visibleLabels(markup)).toEqual(["Texte 1", "Texte 2"]);
    expect(markup).toContain('id="talk-tab-9" aria-selected="true"');
    expect(state.tabs.map((tab) => tab.text)).toEqual(["Premier brouillon", "Deuxième brouillon"]);
    const afterClosingFirst = updateTalkTabs(state, { type: "close", id: 4 });
    expect(visibleLabels(renderTabs(afterClosingFirst))).toEqual(["Texte 1"]);
    expect(afterClosingFirst.activeTabId).toBe(9);
    expect(visibleLabels(renderTabs(updateTalkTabs(afterClosingFirst, { type: "add" })))).toEqual(["Texte 1", "Texte 2"]);
  });
});
