const MAX_HISTORY = 100;
export type TalkTab = { id: number; text: string };
type HistoryEntry =
  | { type: "edit"; id: number; before: string; after: string }
  | { type: "close"; tab: TalkTab; index: number };
type TalkHistory = { past: HistoryEntry[]; future: HistoryEntry[] };

export type TalkTabsState = {
  tabs: TalkTab[];
  activeTabId: number;
  nextId: number;
  history?: TalkHistory;
};

export type TalkTabsAction =
  | { type: "add" }
  | { type: "select"; id: number }
  | { type: "close"; id: number }
  | { type: "undo" | "redo"; id: number }
  | { type: "edit"; id: number; value: string | ((previous: string) => string) };

export function createTalkTabs(): TalkTabsState {
  return { tabs: [{ id: 1, text: "" }], activeTabId: 1, nextId: 2 };
}

function readHistoryEntries(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-MAX_HISTORY).flatMap((entry): HistoryEntry[] => {
    if (entry?.type === "edit" && Number.isSafeInteger(entry.id) && entry.id > 0 &&
        typeof entry.before === "string" && typeof entry.after === "string") {
      return [{ type: "edit", id: entry.id, before: entry.before, after: entry.after }];
    }
    if (entry?.type === "close" && Number.isSafeInteger(entry.tab?.id) && entry.tab.id > 0 &&
        typeof entry.tab.text === "string" && Number.isSafeInteger(entry.index) && entry.index >= 0) {
      return [{ type: "close", tab: { id: entry.tab.id, text: entry.tab.text }, index: entry.index }];
    }
    return [];
  });
}

// Text undo follows the active tab; a closed tab can be restored from any tab.
export function getTalkHistoryAction(state: TalkTabsState, direction: "undo" | "redo", id = state.activeTabId) {
  const entries = state.history?.[direction === "undo" ? "past" : "future"] ?? [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type === "edit" && entry.id === id && state.tabs.some((tab) => tab.id === id)) return { entry, index };
    if (entry.type === "close") {
      const exists = state.tabs.some((tab) => tab.id === entry.tab.id);
      if (direction === "undo" ? !exists : exists && state.tabs.length > 1) return { entry, index };
    }
  }
  return undefined;
}

function recordHistory(state: TalkTabsState, entry: HistoryEntry): TalkHistory {
  return { past: [...(state.history?.past ?? []), entry].slice(-MAX_HISTORY), future: [] };
}

function closeTab(state: TalkTabsState, id: number): TalkTabsState {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  return { ...state, tabs, activeTabId: state.activeTabId === id ? tabs[Math.max(0, index - 1)].id : state.activeTabId };
}

// Recover valid drafts individually; a damaged tab must not discard the others.
export function readTalkTabs(value: unknown): Record<string, TalkTabsState> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value).flatMap(([profileId, candidate]) => {
    if (!candidate || !Array.isArray(candidate.tabs)) return [];
    const seenIds = new Set<number>();
    const tabs: TalkTab[] = [];
    for (const tab of candidate.tabs) {
      if (!tab || !Number.isSafeInteger(tab.id) || tab.id < 1 ||
          typeof tab.text !== "string" || seenIds.has(tab.id)) continue;
      seenIds.add(tab.id);
      tabs.push({ id: tab.id, text: tab.text });
    }
    if (!tabs.length) return [];
    const history = candidate.history ? {
      past: readHistoryEntries(candidate.history.past), future: readHistoryEntries(candidate.history.future),
    } : undefined;
    const historyIds = [...(history?.past ?? []), ...(history?.future ?? [])]
      .map((entry) => entry.type === "close" ? entry.tab.id : entry.id);
    const maxId = Math.max(tabs.reduce((max, tab) => Math.max(max, tab.id), 0), ...historyIds);
    const nextId = Number.isSafeInteger(candidate.nextId) && candidate.nextId > maxId
      ? candidate.nextId : maxId + 1;
    return [[profileId, {
      tabs,
      activeTabId: seenIds.has(candidate.activeTabId) ? candidate.activeTabId : tabs[0].id,
      nextId,
      ...(history ? { history } : {}),
    }] as const];
  });
  return Object.fromEntries(entries);
}

export function updateTalkTabs(state: TalkTabsState, action: TalkTabsAction): TalkTabsState {
  if (action.type === "add") {
    return {
      ...state,
      tabs: [...state.tabs, { id: state.nextId, text: "" }],
      activeTabId: state.nextId,
      nextId: state.nextId + 1,
      ...(state.history ? { history: { ...state.history, future: [] } } : {}),
    };
  }

  const index = state.tabs.findIndex((tab) => tab.id === action.id);
  if (index === -1) return state;

  if (action.type === "select") return { ...state, activeTabId: action.id };

  if (action.type === "edit") {
    const tab = state.tabs[index];
    const text = typeof action.value === "function" ? action.value(tab.text) : action.value;
    if (text === tab.text) return state;
    return {
      ...state,
      tabs: state.tabs.map((item) => item.id === action.id ? { ...item, text } : item),
      history: recordHistory(state, { type: "edit", id: tab.id, before: tab.text, after: text }),
    };
  }

  if (action.type === "undo" || action.type === "redo") {
    const target = getTalkHistoryAction(state, action.type, action.id);
    if (!target) return state;
    const { entry, index: historyIndex } = target;
    let restored: TalkTabsState;
    if (entry.type === "edit") {
      restored = { ...state, tabs: state.tabs.map((tab) => tab.id === entry.id
        ? { ...tab, text: action.type === "undo" ? entry.before : entry.after } : tab) };
    } else if (action.type === "undo") {
      const tabs = [...state.tabs];
      tabs.splice(Math.min(entry.index, tabs.length), 0, { ...entry.tab });
      restored = { ...state, tabs, activeTabId: entry.tab.id };
    } else {
      restored = closeTab(state, entry.tab.id);
    }
    const from = action.type === "undo" ? "past" : "future";
    const to = action.type === "undo" ? "future" : "past";
    const history = state.history!;
    return { ...restored, history: {
      ...history,
      [from]: history[from].filter((_, position) => position !== historyIndex),
      [to]: [...history[to], entry].slice(-MAX_HISTORY),
    } };
  }

  // Keep one writing space available, and never reuse a closed tab's identity.
  if (state.tabs.length === 1) return state;
  return {
    ...closeTab(state, action.id),
    history: recordHistory(state, { type: "close", tab: state.tabs[index], index }),
  };
}

export function updateProfileTalkTabs(
  profiles: Record<string, TalkTabsState>,
  profileId: string,
  action: TalkTabsAction
) {
  return {
    ...profiles,
    [profileId]: updateTalkTabs(profiles[profileId] ?? createTalkTabs(), action),
  };
}