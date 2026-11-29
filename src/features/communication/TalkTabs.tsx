import React from "react";
import type { StyleMap } from "../../shared/types";
import type { TalkTab } from "./talkTabsState";

export type TalkTabsControls = {
  tabs: TalkTab[];
  activeTabId: number;
  saveFailed?: boolean;
  onAdd: () => void;
  onSelect: (id: number) => void;
  onClose: (id: number) => void;
};

export type TalkControls = TalkTabsControls & {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string;
  redoLabel: string;
  onUndo: () => void;
  onRedo: () => void;
};

export default function TalkTabs({
  styles, tabs, activeTabId, onAdd, onSelect, onClose, saveFailed, historyActions, compact = false,
}: TalkTabsControls & { styles: StyleMap; historyActions?: React.ReactNode; compact?: boolean }) {
  const selectedRef = React.useRef<HTMLButtonElement>(null);
  const activeTabIndex = tabs.findIndex((tab) => tab.id === activeTabId);
  const activeTab = tabs[activeTabIndex];

  React.useEffect(() => {
    const selected = selectedRef.current;
    const list = selected?.closest<HTMLElement>('[role="tablist"]');
    if (selected && list) {
      const tabRect = selected.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      if (tabRect.left < listRect.left) list.scrollLeft += tabRect.left - listRect.left;
      else if (tabRect.right > listRect.right) list.scrollLeft += tabRect.right - listRect.right;
    }
    selectedRef.current?.focus({ preventScroll: true });
  }, [activeTabId, tabs.length]);

  const tabButtonStyle = { minHeight: 48, minWidth: 44, padding: compact ? "10px 8px" : "10px 16px", whiteSpace: "nowrap" as const };

  function handleTabKey(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    onSelect(tabs[nextIndex].id);
    document.getElementById(`talk-tab-${tabs[nextIndex].id}`)?.focus();
  }

  return (
    <div style={{ flex: "1 1 0%", minWidth: 0 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <div role="tablist" aria-label="Onglets de texte" style={{ display: "flex", gap: 8, overflowX: "auto", minWidth: 0, padding: "4px 2px" }}>
          {tabs.map((tab, index) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`talk-tab-${tab.id}`}
                aria-selected={tab.id === activeTabId}
                aria-label={`Texte ${index + 1}`}
                aria-controls="talk-panel"
                tabIndex={tab.id === activeTabId ? 0 : -1}
                ref={tab.id === activeTabId ? selectedRef : undefined}
                style={{ ...(tab.id === activeTabId ? styles.primaryButton : styles.secondaryButton), ...tabButtonStyle, flexShrink: 0 }}
                onClick={() => onSelect(tab.id)}
                onKeyDown={(event) => handleTabKey(event, index)}
              >
                {compact ? index + 1 : `Texte ${index + 1}`}
              </button>
          ))}
        </div>
        <button type="button" title="Nouvel onglet de texte" aria-label="Nouvel onglet de texte" style={{ ...styles.secondaryButton, ...tabButtonStyle, flexShrink: 0, minWidth: 48, fontSize: 24 }} onClick={onAdd}>
          <span aria-hidden="true">+</span>
        </button>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginLeft: "auto", flexShrink: 0 }}>
        {historyActions}
        {tabs.length > 1 && activeTab && (
          <button
            type="button"
            aria-label={`Fermer l’onglet Texte ${activeTabIndex + 1}`}
            title={`Fermer l’onglet ouvert : Texte ${activeTabIndex + 1}`}
            style={{ ...styles.secondaryButton, flexShrink: 0, minWidth: 44, minHeight: 48, padding: 8, fontSize: 22 }}
            onClick={() => onClose(activeTab.id)}
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
        </div>
      </div>
      {saveFailed && (
        <p role="alert">La sauvegarde sur cet appareil a échoué. Copiez vos textes avant d’actualiser.</p>
      )}
    </div>
  );
}
