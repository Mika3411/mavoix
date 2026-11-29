import { describe, expect, it } from "vitest";
import { createTalkTabs, updateTalkTabs, updateProfileTalkTabs } from "./talkTabsState";

describe("talk tabs", () => {
  it("opens a blank tab and restores each draft when switching", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "edit", id: 1, value: "Bonjour" });
    state = updateTalkTabs(state, { type: "add" });
    expect(state.activeTabId).toBe(2);
    expect(state.tabs[1].text).toBe("");
    state = updateTalkTabs(state, { type: "edit", id: 2, value: "À bientôt" });
    state = updateTalkTabs(state, { type: "select", id: 1 });
    expect(state.tabs.find((tab) => tab.id === state.activeTabId)?.text).toBe("Bonjour");
    state = updateTalkTabs(state, { type: "select", id: 2 });
    expect(state.tabs.find((tab) => tab.id === state.activeTabId)?.text).toBe("À bientôt");
  });

  it("applies late dictation results to the originating tab", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "add" });
    state = updateTalkTabs(state, { type: "edit", id: 2, value: "Deuxième texte" });
    state = updateTalkTabs(state, { type: "edit", id: 1, value: "Fin de la dictée" });
    expect(state.activeTabId).toBe(2);
    expect(state.tabs.map((tab) => tab.text)).toEqual(["Fin de la dictée", "Deuxième texte"]);
  });

  it("applies sequential keyboard updates only to the targeted draft", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "add" });
    state = updateTalkTabs(state, { type: "edit", id: 2, value: (text) => text + "A" });
    state = updateTalkTabs(state, { type: "edit", id: 2, value: (text) => text + "B" });
    expect(state.tabs.map((tab) => tab.text)).toEqual(["", "AB"]);
    state = updateTalkTabs(state, { type: "edit", id: 2, value: "" });
    expect(state.tabs[1].text).toBe("");
  });

  it("selects the preceding tab when closing the active one and keeps its text", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "edit", id: 1, value: "À conserver" });
    state = updateTalkTabs(state, { type: "add" });
    state = updateTalkTabs(state, { type: "add" });
    state = updateTalkTabs(state, { type: "close", id: 3 });
    expect(state.activeTabId).toBe(2);
    state = updateTalkTabs(state, { type: "close", id: 2 });
    expect(state.activeTabId).toBe(1);
    expect(state.tabs[0].text).toBe("À conserver");
    expect(updateTalkTabs(state, { type: "close", id: 1 })).toBe(state);
  });

  it("can close the first or an inactive tab without disturbing other drafts", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "add" });
    state = updateTalkTabs(state, { type: "add" });
    state = updateTalkTabs(state, { type: "close", id: 2 });
    expect(state.activeTabId).toBe(3);
    state = updateTalkTabs(state, { type: "select", id: 1 });
    state = updateTalkTabs(state, { type: "close", id: 1 });
    expect(state.activeTabId).toBe(3);
  });

  it("ignores stale events for closed tabs and never reuses their ids", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "add" });
    state = updateTalkTabs(state, { type: "close", id: 2 });
    state = updateTalkTabs(state, { type: "add" });
    expect(state.activeTabId).toBe(3);
    expect(updateTalkTabs(state, { type: "edit", id: 2, value: "Résultat tardif" })).toBe(state);
    expect(updateTalkTabs(state, { type: "select", id: 2 })).toBe(state);
  });

  it("keeps drafts and active tabs separate for each profile", () => {
    let profiles = updateProfileTalkTabs({}, "alice", { type: "edit", id: 1, value: "Texte Alice" });
    profiles = updateProfileTalkTabs(profiles, "alice", { type: "add" });
    profiles = updateProfileTalkTabs(profiles, "bob", { type: "edit", id: 1, value: "Texte Bob" });
    expect(profiles.alice.tabs.map((tab) => tab.text)).toEqual(["Texte Alice", ""]);
    expect(profiles.alice.activeTabId).toBe(2);
    expect(profiles.bob.tabs).toEqual([{ id: 1, text: "Texte Bob" }]);
    expect(profiles.bob.activeTabId).toBe(1);
  });
});
