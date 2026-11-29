import { describe, expect, it } from "vitest";
import { createTalkTabs, getTalkHistoryAction, readTalkTabs, updateTalkTabs, updateProfileTalkTabs } from "./talkTabsState";

describe("talk text history", () => {
  it("undoes and redoes typing and clearing, including Unicode", () => {
    let state = createTalkTabs();
    expect(updateTalkTabs(state, { type: "undo", id: 1 })).toBe(state);
    state = updateTalkTabs(state, { type: "edit", id: 1, value: "Bonjour 👋" });
    state = updateTalkTabs(state, { type: "edit", id: 1, value: (text) => text + "\nÀ bientôt" });
    state = updateTalkTabs(state, { type: "edit", id: 1, value: "" });
    state = updateTalkTabs(state, { type: "undo", id: 1 });
    expect(state.tabs[0].text).toBe("Bonjour 👋\nÀ bientôt");
    state = updateTalkTabs(state, { type: "undo", id: 1 });
    expect(state.tabs[0].text).toBe("Bonjour 👋");
    state = updateTalkTabs(state, { type: "redo", id: 1 });
    expect(state.tabs[0].text).toBe("Bonjour 👋\nÀ bientôt");
    state = updateTalkTabs(state, { type: "redo", id: 1 });
    expect(state.tabs[0].text).toBe("");
    expect(updateTalkTabs(state, { type: "redo", id: 1 })).toBe(state);
  });

  it("discards redo after a new edit but keeps it for unchanged text", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "edit", id: 1, value: "Bonjour" });
    state = updateTalkTabs(state, { type: "undo", id: 1 });
    expect(updateTalkTabs(state, { type: "edit", id: 1, value: "" })).toBe(state);
    state = updateTalkTabs(state, { type: "edit", id: 1, value: "Bonsoir" });
    expect(updateTalkTabs(state, { type: "redo", id: 1 })).toBe(state);
    expect(state.tabs[0].text).toBe("Bonsoir");
  });

  it("keeps text history attached to each profile and tab", () => {
    let profiles = updateProfileTalkTabs({}, "alice", { type: "edit", id: 1, value: "Alice 1" });
    profiles = updateProfileTalkTabs(profiles, "alice", { type: "add" });
    profiles = updateProfileTalkTabs(profiles, "alice", { type: "edit", id: 2, value: "Alice 2" });
    profiles = updateProfileTalkTabs(profiles, "bob", { type: "edit", id: 1, value: "Bob" });
    profiles = updateProfileTalkTabs(profiles, "alice", { type: "undo", id: 2 });
    expect(profiles.alice.tabs.map((tab) => tab.text)).toEqual(["Alice 1", ""]);
    expect(profiles.bob.tabs[0].text).toBe("Bob");
    profiles = updateProfileTalkTabs(profiles, "alice", { type: "close", id: 2 });
    profiles = updateProfileTalkTabs(profiles, "alice", { type: "add" });
    expect(profiles.alice.tabs[1].text).toBe("");
    expect(updateTalkTabs(profiles.alice, { type: "redo", id: 2 })).toBe(profiles.alice);
  });

  it("limits history size and recovers valid history without losing drafts", () => {
    let state = createTalkTabs();
    for (let index = 0; index < 120; index += 1) {
      state = updateTalkTabs(state, { type: "edit", id: 1, value: String(index) });
    }
    expect(state.history?.past).toHaveLength(100);
    const recovered = readTalkTabs({ alice: {
      ...state,
      tabs: [{ id: 1, text: "Conservé" }],
      history: { past: [null, { type: "edit", id: 1, before: "Ancien texte", after: "Conservé" }, 42], future: "invalide" },
    } }).alice;
    expect(recovered.tabs[0].text).toBe("Conservé");
    expect(recovered.history?.past).toHaveLength(1);
    expect(recovered.history?.future).toEqual([]);
    expect(updateTalkTabs(recovered, { type: "undo", id: 1 }).tabs[0].text).toBe("Ancien texte");
  });

  it("restores closed tabs with their text and position, then redoes the closure", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "add" });
    state = updateTalkTabs(state, { type: "edit", id: 2, value: "À retrouver 👋" });
    state = updateTalkTabs(state, { type: "add" });
    state = updateTalkTabs(state, { type: "close", id: 2 });
    expect(getTalkHistoryAction(state, "undo")?.entry.type).toBe("close");
    state = updateTalkTabs(state, { type: "undo", id: 3 });
    expect(state.tabs.map((tab) => tab.id)).toEqual([1, 2, 3]);
    expect(state.tabs[1].text).toBe("À retrouver 👋");
    expect(state.activeTabId).toBe(2);
    state = updateTalkTabs(state, { type: "redo", id: 2 });
    expect(state.tabs.map((tab) => tab.id)).toEqual([1, 3]);
    state = updateTalkTabs(state, { type: "undo", id: state.activeTabId });
    expect(state.tabs[1].text).toBe("À retrouver 👋");
    state = updateTalkTabs(state, { type: "edit", id: 2, value: "Texte modifié" });
    expect(getTalkHistoryAction(state, "redo")).toBeUndefined();
  });

  it("undoes recent typing before restoring a closed tab and supports repeated closures", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "add" });
    state = updateTalkTabs(state, { type: "add" });
    state = updateTalkTabs(state, { type: "close", id: 3 });
    state = updateTalkTabs(state, { type: "close", id: 2 });
    state = updateTalkTabs(state, { type: "edit", id: 1, value: "Nouveau texte" });
    state = updateTalkTabs(state, { type: "undo", id: 1 });
    expect(state.tabs).toEqual([{ id: 1, text: "" }]);
    state = updateTalkTabs(state, { type: "undo", id: 1 });
    expect(state.tabs.map((tab) => tab.id)).toEqual([1, 2]);
    state = updateTalkTabs(state, { type: "undo", id: 2 });
    expect(state.tabs.map((tab) => tab.id)).toEqual([1, 2, 3]);
    state = updateTalkTabs(state, { type: "redo", id: 3 });
    state = updateTalkTabs(state, { type: "redo", id: state.activeTabId });
    expect(state.tabs).toEqual([{ id: 1, text: "" }]);
    state = updateTalkTabs(state, { type: "redo", id: 1 });
    expect(state.tabs[0].text).toBe("Nouveau texte");
  });

  it("does not undo another open tab's text when switching", () => {
    let state = updateTalkTabs(createTalkTabs(), { type: "edit", id: 1, value: "Un" });
    state = updateTalkTabs(state, { type: "add" });
    state = updateTalkTabs(state, { type: "edit", id: 2, value: "Deux" });
    state = updateTalkTabs(state, { type: "select", id: 1 });
    state = updateTalkTabs(state, { type: "undo", id: 1 });
    expect(state.tabs.map((tab) => tab.text)).toEqual(["", "Deux"]);
    state = updateTalkTabs(state, { type: "redo", id: 1 });
    expect(state.tabs.map((tab) => tab.text)).toEqual(["Un", "Deux"]);
  });
});
