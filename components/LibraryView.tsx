"use client";

import { useState, useEffect } from "react";
import PaperTable, { Paper, SortField, SortOrder } from "./PaperTable";

export interface QueueSummary {
  total: number;
  pending: number;
  downloading: number;
  converting: number;
  extracting: number;
  complete: number;
  failed: number;
  processing: boolean;
}

interface Props {
  papers: Paper[];
  onSelectPaper: (paper: Paper) => void;
  onOpenUpload?: () => void;
  uploading: boolean;
  uploadProgress: string;
  selectedPaperId?: string | null;
  loadingPaperId?: string | null;
  sortField: SortField;
  sortOrder: SortOrder;
  onSort: (field: SortField) => void;
  onSearch: (query: string) => void;
  queueSummary?: QueueSummary | null;
  onRetryFailed?: () => void;
  onClearCompleted?: () => void;
  onToggleReader?: () => void;
  onDeletePaper?: (paperId: string) => void;
  mobile?: boolean;
}

export default function LibraryView({
  papers,
  onSelectPaper,
  onOpenUpload,
  uploading,
  uploadProgress,
  selectedPaperId,
  loadingPaperId,
  sortField,
  sortOrder,
  onSort,
  onSearch,
  queueSummary,
  onRetryFailed,
  onClearCompleted,
  onToggleReader,
  onDeletePaper,
  mobile,
}: Props) {
  const [searchInput, setSearchInput] = useState("");

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      onSearch(searchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, onSearch]);

  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-primary)",
      }}
    >
      {/* Header */}
      <div
        className={mobile ? "mobile-header" : undefined}
        style={{
          padding: mobile ? "12px 16px" : "20px 24px",
          borderBottom: "1px solid var(--border)",
          display: "flex",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
        }}
      >
        <input
          type="text"
          placeholder="Search papers..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          style={{
            background: "var(--bg-secondary)",
            color: "var(--text-primary)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "8px 14px",
            fontSize: "14px",
            outline: "none",
            width: mobile ? "100%" : "260px",
            flex: mobile ? 1 : undefined,
            minWidth: 0,
          }}
        />

        {!mobile && <div style={{ flex: 1 }} />}

        {onToggleReader && !mobile && (
          <button
            onClick={onToggleReader}
            title="Open Reader"
            style={{
              background: "transparent",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              padding: "6px 8px",
              cursor: "pointer",
              color: "var(--text-secondary)",
              display: "flex",
              alignItems: "center",
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </svg>
          </button>
        )}

        <button
          onClick={onOpenUpload}
          disabled={uploading}
          title="Upload PDF"
          style={{
            background: "transparent",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "6px 8px",
            cursor: uploading ? "wait" : "pointer",
            color: "var(--text-secondary)",
            display: "flex",
            alignItems: "center",
            flexShrink: 0,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        </button>
      </div>

      {/* Upload progress */}
      {uploadProgress && (
        <div
          style={{
            padding: "8px 24px",
            background: "var(--bg-secondary)",
            borderBottom: "1px solid var(--border)",
            color: "var(--text-secondary)",
            fontSize: "13px",
          }}
        >
          {uploadProgress}
        </div>
      )}

      {/* Queue status */}
      {queueSummary && queueSummary.total > 0 && (
        <div
          style={{
            padding: "8px 24px",
            background: "var(--bg-secondary)",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            gap: "12px",
            fontSize: "13px",
          }}
        >
          {queueSummary.processing && (
            <span style={{ color: "var(--accent)" }}>
              Ingesting: {queueSummary.downloading + queueSummary.converting + queueSummary.extracting} active
              {queueSummary.pending > 0 && `, ${queueSummary.pending} queued`}
            </span>
          )}
          {queueSummary.failed > 0 && (
            <span style={{ color: "#ef4444" }}>
              {queueSummary.failed} failed
            </span>
          )}
          <span style={{ flex: 1 }} />
          {queueSummary.failed > 0 && onRetryFailed && (
            <button
              onClick={onRetryFailed}
              style={{
                background: "transparent",
                color: "var(--accent)",
                border: "1px solid var(--accent)",
                borderRadius: "4px",
                padding: "2px 8px",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              Retry Failed
            </button>
          )}
        </div>
      )}

      {/* Table */}
      <div style={{ flex: 1, overflowY: "auto", padding: "0 8px" }}>
        <PaperTable
          papers={papers}
          sortField={sortField}
          sortOrder={sortOrder}
          onSort={onSort}
          onSelect={onSelectPaper}
          onDelete={onDeletePaper}
          selectedId={selectedPaperId}
          loadingId={loadingPaperId}
          searching={!!searchInput}
          mobile={mobile}
        />
      </div>

      {/* Empty state with drop hint */}
      {papers.length === 0 && !uploading && !searchInput && (
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            textAlign: "center",
            color: "var(--text-secondary)",
          }}
        >
          <p style={{ fontSize: "16px", marginBottom: "8px" }}>
            No papers yet
          </p>
          <p style={{ fontSize: "13px" }}>
            Click the upload icon to add a paper
          </p>
        </div>
      )}
    </div>
  );
}
