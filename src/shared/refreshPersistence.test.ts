import React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStoredValue, writeStoredValue, readScrollPosition } from "./browserStorage";
import useStoredState from "./useStoredState";
import useTalkTabs from "../features/communication/useTalkTabs";
import { readTalkTabs } from "../features/communication/talkTabsState";
import { readAppPage } from "../app/navigation/navigationState";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

function mount<T>(useHook: () => T): T {
  let result: T;
  function Probe() {
    result = useHook();
    return null;
  }
  renderToString(React.createElement(Probe));
  return result!;
}

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: memoryStorage(), sessionStorage: memoryStorage() });
});
afterEach(() => vi.unstubAllGlobals());

describe("refresh persistence", () => {
  it("restores all drafts and the selected tab after a new mount", () => {
    const first = mount(() => useTalkTabs("alice"));
    first.setText("Bonjour 👋\nDeuxième ligne");
    first.addTab();
    const second = mount(() => useTalkTabs("alice"));
    expect(second.activeTabId).toBe(2);
    second.setText("Un autre texte");

    const restored = mount(() => useTalkTabs("alice"));
    expect(restored.activeTabId).toBe(2);
    expect(restored.text).toBe("Un autre texte");
    expect(restored.tabs.map((tab) => tab.text)).toEqual(["Bonjour 👋\nDeuxième ligne", "Un autre texte"]);
  });

  it("writes every edit immediately and keeps successive updates before rendering", () => {
    const view = mount(() => useTalkTabs("alice"));
    view.setText((text) => text + "A");
    view.setText((text) => text + "B");
    view.addTab();
    view.setText((text) => text + "C");
    const saved = readStoredValue("local", "maVoixTalkTabs.v1", {}, readTalkTabs);
    expect(saved.alice.tabs.map((tab) => tab.text)).toEqual(["ABC", ""]);
    expect(saved.alice.activeTabId).toBe(2);
  });

  it("does not resurrect a closed or cleared draft after reload", () => {
    let view = mount(() => useTalkTabs("alice"));
    view.setText("À effacer");
    view.addTab();
    view = mount(() => useTalkTabs("alice"));
    view.closeTab(2);
    view = mount(() => useTalkTabs("alice"));
    view.setText("");
    view = mount(() => useTalkTabs("alice"));
    expect(view.tabs).toEqual([{ id: 1, text: "" }]);
    expect(view.nextId).toBe(3);
  });

  it("restores each profile independently", () => {
    mount(() => useTalkTabs("alice")).setText("Texte Alice");
    mount(() => useTalkTabs("bob")).setText("Texte Bob");
    expect(mount(() => useTalkTabs("alice")).text).toBe("Texte Alice");
    expect(mount(() => useTalkTabs("bob")).text).toBe("Texte Bob");
  });

  it("restores undo and redo for the active tab after refreshing", () => {
    let view = mount(() => useTalkTabs("alice"));
    view.setText("À retrouver");
    view.setText("");
    view = mount(() => useTalkTabs("alice"));
    expect(view.canUndo).toBe(true);
    view.undo();
    view = mount(() => useTalkTabs("alice"));
    expect(view.text).toBe("À retrouver");
    expect(view.canRedo).toBe(true);
    view.redo();
    expect(mount(() => useTalkTabs("alice")).text).toBe("");
  });

  it("can reopen a closed tab after refresh with its draft and history", () => {
    mount(() => useTalkTabs("alice")).addTab();
    let view = mount(() => useTalkTabs("alice"));
    view.setText("Onglet fermé à récupérer");
    view.closeTab(2);
    view = mount(() => useTalkTabs("alice"));
    expect(view.undoLabel).toBe("Rouvrir l’onglet fermé");
    view.undo();
    view = mount(() => useTalkTabs("alice"));
    expect(view.activeTabId).toBe(2);
    expect(view.text).toBe("Onglet fermé à récupérer");
    expect(view.redoLabel).toBe("Refermer l’onglet rétabli");
    view.redo();
    expect(mount(() => useTalkTabs("alice")).tabs).toEqual([{ id: 1, text: "" }]);
  });

  it("restores the current page and rejects an unknown page", () => {
    const usePage = () => useStoredState("session", "page", "communication", readAppPage);
    mount(usePage)[1]("reglages");
    expect(mount(usePage)[0]).toBe("reglages");
    writeStoredValue("session", "page", "missing-page");
    expect(mount(usePage)[0]).toBe("communication");
  });

  it("recovers intact drafts and repairs selection and numbering in damaged storage", () => {
    const restored = readTalkTabs({
      alice: { tabs: [{ id: 4, text: "Conservé" }, null, { id: 4, text: "Doublon" }, { id: -1, text: "Invalide" }], activeTabId: 99, nextId: 1 },
      bob: null,
    });
    expect(restored).toEqual({ alice: { tabs: [{ id: 4, text: "Conservé" }], activeTabId: 4, nextId: 5 } });
    window.localStorage.setItem("maVoixTalkTabs.v1", "JSON incomplet {");
    expect(mount(() => useTalkTabs("alice")).tabs).toEqual([{ id: 1, text: "" }]);
  });

  it("handles denied storage without breaking typing and reports failed writes", () => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("Blocked"); } });
    const view = mount(() => useTalkTabs("alice"));
    expect(() => view.setText("Encore utilisable")).not.toThrow();
    expect(writeStoredValue("local", "test", "value")).toBe(false);
  });

  it("preserves scroll positions and rejects invalid ones", () => {
    writeStoredValue("session", "scroll:reglages:2", 362.5);
    expect(readStoredValue("session", "scroll:reglages:2", 0, readScrollPosition)).toBe(362.5);
    expect(readScrollPosition(-30)).toBe(0);
    expect(readScrollPosition("362.5")).toBe(0);
    expect(readScrollPosition(Infinity)).toBe(0);
  });
});
