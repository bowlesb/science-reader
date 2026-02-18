"use client";

export type MobileTab = "library" | "paper" | "chat";

interface Props {
  activeTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  paperLoaded: boolean;
}

export default function MobileTabBar({ activeTab, onTabChange, paperLoaded }: Props) {
  return (
    <div className="mobile-tab-bar">
      <button
        className={activeTab === "library" ? "active" : ""}
        onClick={() => onTabChange("library")}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
        Library
      </button>
      <button
        className={`${activeTab === "paper" ? "active" : ""} ${!paperLoaded ? "disabled" : ""}`}
        onClick={() => paperLoaded && onTabChange("paper")}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
        Paper
      </button>
      <button
        className={`${activeTab === "chat" ? "active" : ""} ${!paperLoaded ? "disabled" : ""}`}
        onClick={() => paperLoaded && onTabChange("chat")}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        Chat
      </button>
    </div>
  );
}
