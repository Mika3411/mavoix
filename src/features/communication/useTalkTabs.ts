import { useCallback } from "react";
import { createTalkTabs, readTalkTabs, getTalkHistoryAction, updateProfileTalkTabs, type TalkTabsAction, type TalkTabsState } from "./talkTabsState";
import type { StateSetter } from "../../shared/types";
import useStoredState from "../../shared/useStoredState";

export default function useTalkTabs(profileId: string) {
  const [profiles, setProfiles, saveFailed] = useStoredState<Record<string, TalkTabsState>>(
    "local", "maVoixTalkTabs.v1", {}, readTalkTabs
  );
  const state = profiles[profileId] ?? createTalkTabs();
  const { activeTabId } = state;
  const activeTab = state.tabs.find((tab) => tab.id === activeTabId)!;
  const undoAction = getTalkHistoryAction(state, "undo");
  const redoAction = getTalkHistoryAction(state, "redo");

  const dispatch = useCallback((action: TalkTabsAction) => {
    setProfiles((previous) => updateProfileTalkTabs(previous, profileId, action));
  }, [profileId, setProfiles]);

  // Dictation and asynchronous edits remain attached to their original tab.
  const setText: StateSetter<string> = useCallback((value) => {
    dispatch({ type: "edit", id: activeTabId, value });
  }, [dispatch, activeTabId]);

  return {
    ...state,
    text: activeTab.text,
    canUndo: !!undoAction,
    canRedo: !!redoAction,
    undoLabel: undoAction?.entry.type === "close" ? "Rouvrir l’onglet fermé" : "Annuler la dernière modification",
    redoLabel: redoAction?.entry.type === "close" ? "Refermer l’onglet rétabli" : "Rétablir la modification",
    undo: () => dispatch({ type: "undo", id: activeTabId }),
    redo: () => dispatch({ type: "redo", id: activeTabId }),
    setText,
    saveFailed,
    addTab: () => dispatch({ type: "add" }),
    selectTab: (id: number) => dispatch({ type: "select", id }),
    closeTab: (id: number) => dispatch({ type: "close", id }),
  };
}
