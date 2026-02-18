"use client";

import { useState, useEffect, useCallback, useMemo, useRef, FormEvent } from "react";
import { ImperativePanelHandle, Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import CollapseHandle from "@/components/CollapseHandle";
import MarkdownReader, { SelectionAction } from "@/components/MarkdownReader";
import LibraryView, { QueueSummary } from "@/components/LibraryView";
import ChatPanel, { ChatMessage, ChatHistoryItem } from "@/components/ChatPanel";
import { Paper, SortField, SortOrder } from "@/components/PaperTable";
import UploadModal from "@/components/UploadModal";
import { useDeviceType } from "@/hooks/useDeviceType";
import MobileTabBar, { MobileTab } from "@/components/MobileTabBar";

type ViewMode = "library" | "reader" | "browse";

export default function Home() {
  // ─── Device type ─────────────────────────────────────────────
  const device = useDeviceType();
  const isMobile = device === "mobile";
  const isTablet = device === "tablet";

  // ─── Mobile tab state ────────────────────────────────────────
  const [mobileTab, setMobileTab] = useState<MobileTab>("library");

  // ─── View mode state machine ───────────────────────────────────
  const [viewMode, setViewMode] = useState<ViewMode>("library");

  // ─── Paper state ───────────────────────────────────────────────
  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [paperHtml, setPaperHtml] = useState<string | null>(null);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("created_at");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");
  const [loadingPaperId, setLoadingPaperId] = useState<string | null>(null);

  // ─── Upload state ──────────────────────────────────────────────
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  // ─── Chat state ────────────────────────────────────────────────
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState("");
  const [chatHistory, setChatHistory] = useState<ChatHistoryItem[]>([]);
  const [chatPanelView, setChatPanelView] = useState<"chat" | "history">("chat");
  const [pendingHighlight, setPendingHighlight] = useState<{ text: string; anchor: string } | null>(null);

  // ─── Collapsible panel refs & state ──────────────────────────
  const readerPdfPanelRef = useRef<ImperativePanelHandle>(null);
  const readerChatPanelRef = useRef<ImperativePanelHandle>(null);
  const browseLibraryPanelRef = useRef<ImperativePanelHandle>(null);
  const browsePdfPanelRef = useRef<ImperativePanelHandle>(null);

  const [readerPdfCollapsed, setReaderPdfCollapsed] = useState(false);
  const [readerChatCollapsed, setReaderChatCollapsed] = useState(false);
  const [browseLibraryCollapsed, setBrowseLibraryCollapsed] = useState(false);
  const [browsePdfCollapsed, setBrowsePdfCollapsed] = useState(false);

  // Reset collapse states when switching views
  useEffect(() => {
    setReaderPdfCollapsed(false);
    setReaderChatCollapsed(false);
    setBrowseLibraryCollapsed(false);
    setBrowsePdfCollapsed(false);
  }, [viewMode]);

  // ─── Ingestion queue ──────────────────────────────────────────
  const [queueSummary, setQueueSummary] = useState<QueueSummary | null>(null);
  const fetchPapersRef = useRef<(() => Promise<void>) | null>(null);

  async function handleRetryFailed() {
    await fetch("/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "retry" }),
    });
  }

  async function handleClearCompleted() {
    await fetch("/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "clear" }),
    });
  }

  // ─── Data loading ──────────────────────────────────────────────

  const fetchPapers = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (searchQuery) params.set("q", searchQuery);
      else {
        params.set("sort", sortField);
        params.set("order", sortOrder);
      }
      const res = await fetch(`/api/papers?${params}`);
      const data = await res.json();
      setPapers(data.papers || []);
    } catch {
      /* ignore */
    }
  }, [searchQuery, sortField, sortOrder]);

  useEffect(() => {
    fetchPapers();
  }, [fetchPapers]);

  // Keep ref current so the queue poller always uses latest sort/search
  fetchPapersRef.current = fetchPapers;

  useEffect(() => {
    let active = true;
    async function pollQueue() {
      try {
        const res = await fetch("/api/ingest");
        const data = await res.json();
        if (active) setQueueSummary(data.summary);
        if (data.summary?.complete > 0) {
          handleClearCompleted();
        }
        if (data.summary?.processing || data.summary?.complete > 0) {
          fetchPapersRef.current?.();
        }
      } catch { /* ignore */ }
    }
    pollQueue();
    const interval = setInterval(pollQueue, 3000);
    return () => { active = false; clearInterval(interval); };
  }, []);

  // Auto-load the first completed paper on initial page load
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (!autoLoaded.current && papers.length > 0 && !activePaperId) {
      const firstReady = papers.find(p => !p.ingestion_status);
      if (firstReady) {
        autoLoaded.current = true;
        loadPaper(firstReady);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [papers]);

  const fetchChatHistory = useCallback(async () => {
    if (!activePaperId) return;
    try {
      const res = await fetch(`/api/chats?paperId=${activePaperId}`);
      const data = await res.json();
      setChatHistory(data.chats || []);
    } catch {
      /* ignore */
    }
  }, [activePaperId]);

  useEffect(() => {
    fetchChatHistory();
  }, [fetchChatHistory]);

  // ─── Handlers ──────────────────────────────────────────────────

  async function handleUpload(file: File) {
    setUploading(true);
    setUploadProgress("Uploading to Mathpix for conversion...");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Upload failed");
      }
      const data = await res.json();
      setPaperHtml(data.html);
      setActivePaperId(data.documentId);
      setMessages([]);
      setActiveChatId(null);
      setChatPanelView("chat");
      setUploadProgress("");
      if (isMobile) {
        setMobileTab("paper");
      } else {
        setViewMode("reader");
      }
      fetchPapers();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      setUploadProgress(`Error: ${msg}`);
      throw err;
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadUrl(url: string) {
    setUploading(true);
    setUploadProgress("Queuing URL for ingestion...");
    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls: [url] }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Ingestion failed");
      }
      setUploadProgress("URL queued for ingestion");
      setTimeout(() => setUploadProgress(""), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ingestion failed";
      setUploadProgress(`Error: ${msg}`);
      throw err;
    } finally {
      setUploading(false);
    }
  }

  async function loadPaper(paper: Paper) {
    if (paper.ingestion_status) return;
    setLoadingPaperId(paper.id);
    try {
      const res = await fetch(`/api/papers?id=${paper.id}`);
      if (!res.ok) throw new Error("Failed to load paper");
      const data = await res.json();
      setPaperHtml(data.html);
      setActivePaperId(data.documentId);
      setMessages([]);
      setActiveChatId(null);
      setChatPanelView("history");
      if (isMobile) {
        setMobileTab("paper");
      } else if (viewMode === "library") {
        setViewMode("browse");
      }
      // In browse mode, stay in browse
      // Refresh paper list so last_opened_at updates
      fetchPapers();
    } catch {
      setUploadProgress("Error loading paper");
    } finally {
      setLoadingPaperId(null);
    }
  }

  function handleSort(field: SortField) {
    if (field === sortField) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  }

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  async function sendMessage(content: string, highlightText?: string, highlightAnchor?: string, forceNewChat?: boolean) {
    if (!activePaperId || !content.trim()) return;

    const userMsg: ChatMessage = { role: "user", content: content.trim() };
    const newMessages = [userMsg];
    setMessages(newMessages);
    setInput("");
    setSending(true);
    setAgentStatus("Thinking...");
    setStreamingContent("");
    setChatPanelView("chat");

    const chatIdToUse = forceNewChat ? null : activeChatId;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: newMessages,
          documentId: activePaperId,
          chatId: chatIdToUse,
          highlightText,
          highlightAnchor,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Chat request failed");
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No response stream");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        // Keep the last (possibly incomplete) line in the buffer
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const json = line.slice(6);
          if (!json) continue;

          try {
            const event = JSON.parse(json);
            if (event.type === "status") {
              setAgentStatus(event.message);
              setStreamingContent("");
            } else if (event.type === "text_delta") {
              setAgentStatus(null);
              setStreamingContent((prev) => prev + event.text);
            } else if (event.type === "result") {
              setMessages([
                ...newMessages,
                { role: "assistant", content: event.content },
              ]);
              if (event.chatId && !activeChatId) {
                setActiveChatId(event.chatId);
              }
              fetchChatHistory();
            } else if (event.type === "error") {
              throw new Error(event.message || "Chat failed");
            }
          } catch (parseErr) {
            // If it's our own rethrown error, propagate it
            if (parseErr instanceof Error && parseErr.message !== "Chat failed" && parseErr.message !== json) {
              throw parseErr;
            }
          }
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Chat failed";
      setMessages([
        ...newMessages,
        { role: "assistant", content: `Error: ${msg}` },
      ]);
    } finally {
      setSending(false);
      setAgentStatus(null);
      setStreamingContent("");
    }
  }

  function handleSelectionAction(selectedText: string, action: SelectionAction) {
    const anchor = selectedText.slice(0, 100);
    let prompt: string;
    if (action === "define") {
      prompt = `Define and explain this concept in general terms:\n\n"${selectedText}"`;
    } else if (action === "relevance") {
      prompt = `Explain the relevance and role of this passage within the paper:\n\n"${selectedText}"`;
    } else {
      prompt = `Ingest this paper: ${selectedText}`;
    }
    setMessages([]);
    setActiveChatId(null);
    setChatPanelView("chat");
    if (isMobile) {
      setMobileTab("chat");
      // Auto-send on mobile, always as a brand new chat
      sendMessage(prompt, selectedText, anchor, true);
    } else {
      setInput(prompt);
      setPendingHighlight({ text: selectedText, anchor });
      setViewMode("reader");
    }
  }

  function handleNewChat() {
    setMessages([]);
    setActiveChatId(null);
    setChatPanelView("chat");
  }

  async function handleLoadChat(chatId: string) {
    try {
      const res = await fetch(`/api/chats/${chatId}/messages`);
      const data = await res.json();
      const msgs: ChatMessage[] = (data.messages || []).map(
        (m: { role: string; content: string }) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        })
      );
      setMessages(msgs);
      setActiveChatId(chatId);
      setChatPanelView("chat");

      // Scroll the PDF to this chat's highlight anchor
      const chat = chatHistory.find((c) => c.id === chatId);
      if (chat?.highlight_anchor) {
        handleHighlightClick(chat.highlight_anchor);
      }
    } catch {
      /* ignore */
    }
  }

  function handleHighlightClick(anchor: string) {
    // Send a postMessage to the iframe to scroll to/highlight the text
    const iframe = document.querySelector("iframe");
    if (iframe?.contentWindow) {
      iframe.contentWindow.postMessage(
        { type: "scroll-to-text", text: anchor },
        "*"
      );
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (pendingHighlight) {
      sendMessage(input, pendingHighlight.text, pendingHighlight.anchor, true);
      setPendingHighlight(null);
    } else {
      sendMessage(input);
    }
  }

  function goToLibrary() {
    if (paperHtml && activePaperId) {
      // Paper is open: slide into browse mode keeping the paper visible
      setViewMode("browse");
    } else {
      // No paper open: go to full-screen library
      setViewMode("library");
    }
  }

  function goToFullLibrary() {
    setViewMode("library");
    setPaperHtml(null);
    setActivePaperId(null);
    setMessages([]);
    setActiveChatId(null);
  }

  function toggleBrowse() {
    setViewMode(viewMode === "browse" ? "reader" : "browse");
  }

  async function handleDeletePaper(paperId: string) {
    try {
      const res = await fetch(`/api/papers?id=${paperId}`, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Delete failed");
      }
      // If the deleted paper is currently active, clear it
      if (activePaperId === paperId) {
        setPaperHtml(null);
        setActivePaperId(null);
        setMessages([]);
        setActiveChatId(null);
        if (viewMode !== "library") setViewMode("library");
      }
      fetchPapers();
    } catch {
      /* ignore */
    }
  }

  // ─── PDF highlights from chat history ─────────────────────────
  const pdfHighlights = useMemo(
    () =>
      chatHistory
        .filter((c) => c.highlight_anchor)
        .map((c) => ({ text: c.highlight_anchor!, chatId: c.id })),
    [chatHistory]
  );

  const handleChatHighlightClick = useCallback(
    (chatId: string) => {
      if (isMobile) {
        setMobileTab("chat");
      } else {
        setViewMode("reader");
      }
      handleLoadChat(chatId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatHistory, isMobile]
  );

  // ─── Render ────────────────────────────────────────────────────

  const uploadModal = (
    <UploadModal open={uploadModalOpen} onClose={() => setUploadModalOpen(false)}
      onUploadFile={handleUpload} onUploadUrl={handleUploadUrl} />
  );

  const resizeHandleWidth = isTablet ? 24 : 6;
  const panelMinSize = isTablet ? 20 : 30;

  // ─── Mobile render: single-view with bottom tab bar ──────────
  if (isMobile) {
    return (
      <div className="mobile-app-container">
        {uploadModal}
        <div className="mobile-content-area">
          {mobileTab === "library" && (
            <LibraryView
              papers={papers}
              onSelectPaper={loadPaper}
              onOpenUpload={() => setUploadModalOpen(true)}
              uploading={uploading}
              uploadProgress={uploadProgress}
              selectedPaperId={activePaperId}
              loadingPaperId={loadingPaperId}
              sortField={sortField}
              sortOrder={sortOrder}
              onSort={handleSort}
              onSearch={handleSearch}
              queueSummary={queueSummary}
              onRetryFailed={handleRetryFailed}
              onClearCompleted={handleClearCompleted}
              onDeletePaper={handleDeletePaper}
              mobile
            />
          )}
          {mobileTab === "paper" && (
            <div style={{ height: "100%", background: "var(--paper-bg)" }}>
              {paperHtml ? (
                <MarkdownReader
                  html={paperHtml}
                  onSelectionAction={handleSelectionAction}
                  darkMode={false}
                  highlights={pdfHighlights}
                  onChatHighlightClick={handleChatHighlightClick}
                  mobile
                />
              ) : (
                <div style={{
                  display: "flex", alignItems: "center", justifyContent: "center",
                  height: "100%", color: "var(--text-secondary)", fontSize: "14px",
                }}>
                  Select a paper from the Library tab
                </div>
              )}
            </div>
          )}
          {mobileTab === "chat" && (
            <ChatPanel
              messages={messages}
              sending={sending}
              agentStatus={agentStatus}
              streamingContent={streamingContent}
              input={input}
              onInputChange={setInput}
              onSubmit={handleSubmit}
              onNewChat={handleNewChat}
              chatHistory={chatHistory}
              onLoadChat={handleLoadChat}
              onHighlightClick={handleHighlightClick}
              activeChatId={activeChatId}
              panelView={chatPanelView}
              onPanelViewChange={setChatPanelView}
              mobile
            />
          )}
        </div>
        <MobileTabBar
          activeTab={mobileTab}
          onTabChange={setMobileTab}
          paperLoaded={!!paperHtml}
        />
      </div>
    );
  }

  // ─── Desktop & Tablet render paths ───────────────────────────

  // Library view (full screen)
  if (viewMode === "library") {
    return (
      <div style={{ height: "100vh", position: "relative", overflow: "hidden" }}>
        {uploadModal}
        <LibraryView
          papers={papers}
          onSelectPaper={loadPaper}
          onOpenUpload={() => setUploadModalOpen(true)}
          uploading={uploading}
          uploadProgress={uploadProgress}
          selectedPaperId={activePaperId}
          loadingPaperId={loadingPaperId}
          sortField={sortField}
          sortOrder={sortOrder}
          onSort={handleSort}
          onSearch={handleSearch}
          queueSummary={queueSummary}
          onRetryFailed={handleRetryFailed}
          onClearCompleted={handleClearCompleted}
          onDeletePaper={handleDeletePaper}
        />
      </div>
    );
  }

  // Reader view (PDF left | Chat right)
  if (viewMode === "reader") {
    return (
      <div style={{ height: "100vh", position: "relative", overflow: "hidden" }}>
        {uploadModal}
        <PanelGroup direction="horizontal" style={{ height: "100%", overflow: "hidden" }}>
          <Panel
            ref={readerPdfPanelRef}
            defaultSize={50}
            minSize={panelMinSize}
            collapsible={true}
            collapsedSize={0}
            onCollapse={() => setReaderPdfCollapsed(true)}
            onExpand={() => setReaderPdfCollapsed(false)}
          >
            <div style={{ height: "100%", background: "var(--paper-bg)" }}>
              {paperHtml && (
                <MarkdownReader
                  html={paperHtml}
                  onSelectionAction={handleSelectionAction}
                  darkMode={false}
                  highlights={pdfHighlights}
                  onChatHighlightClick={handleChatHighlightClick}
                />
              )}
            </div>
          </Panel>

          <PanelResizeHandle
            className={isTablet ? "tablet-resize-handle" : undefined}
            style={{
              width: resizeHandleWidth,
              background: "var(--resize-handle)",
              cursor: "col-resize",
            }}
          />

          <Panel
            ref={readerChatPanelRef}
            defaultSize={50}
            minSize={isTablet ? 15 : 25}
            collapsible={true}
            collapsedSize={0}
            onCollapse={() => setReaderChatCollapsed(true)}
            onExpand={() => setReaderChatCollapsed(false)}
          >
            <ChatPanel
              messages={messages}
              sending={sending}
              agentStatus={agentStatus}
              streamingContent={streamingContent}
              input={input}
              onInputChange={setInput}
              onSubmit={handleSubmit}
              onNewChat={handleNewChat}
              chatHistory={chatHistory}
              onLoadChat={handleLoadChat}
              onHighlightClick={handleHighlightClick}
              activeChatId={activeChatId}
              panelView={chatPanelView}
              onPanelViewChange={setChatPanelView}
              onLibrary={goToLibrary}
            />
          </Panel>
        </PanelGroup>
        <CollapseHandle
          side="left"
          visible={readerPdfCollapsed}
          onClick={() => readerPdfPanelRef.current?.expand()}
          label="Show PDF"
          touch={isTablet}
        />
        <CollapseHandle
          side="right"
          visible={readerChatCollapsed}
          onClick={() => readerChatPanelRef.current?.expand()}
          label="Show Chat"
          touch={isTablet}
        />
      </div>
    );
  }

  // Browse view (Library left | PDF right)
  return (
    <div style={{ height: "100vh", position: "relative", overflow: "hidden" }}>
      {uploadModal}
      <PanelGroup direction="horizontal" style={{ height: "100%", overflow: "hidden" }}>
        <Panel
          ref={browseLibraryPanelRef}
          defaultSize={50}
          minSize={isTablet ? 15 : 20}
          collapsible={true}
          collapsedSize={0}
          onCollapse={() => setBrowseLibraryCollapsed(true)}
          onExpand={() => setBrowseLibraryCollapsed(false)}
        >
          <LibraryView
            papers={papers}
            onSelectPaper={loadPaper}
            onOpenUpload={() => setUploadModalOpen(true)}
            uploading={uploading}
            uploadProgress={uploadProgress}
            selectedPaperId={activePaperId}
            loadingPaperId={loadingPaperId}
            sortField={sortField}
            sortOrder={sortOrder}
            onSort={handleSort}
            onSearch={handleSearch}
            queueSummary={queueSummary}
            onRetryFailed={handleRetryFailed}
            onClearCompleted={handleClearCompleted}
            onToggleReader={toggleBrowse}
            onDeletePaper={handleDeletePaper}
          />
        </Panel>

        <PanelResizeHandle
          className={isTablet ? "tablet-resize-handle" : undefined}
          style={{
            width: resizeHandleWidth,
            background: "var(--resize-handle)",
            cursor: "col-resize",
          }}
        />

        <Panel
          ref={browsePdfPanelRef}
          defaultSize={50}
          minSize={panelMinSize}
          collapsible={true}
          collapsedSize={0}
          onCollapse={() => setBrowsePdfCollapsed(true)}
          onExpand={() => setBrowsePdfCollapsed(false)}
        >
          <div
            style={{ height: "100%", background: "var(--paper-bg)", position: "relative" }}
            onMouseEnter={(e) => {
              const btn = e.currentTarget.querySelector("[data-close-btn]") as HTMLElement;
              if (btn) btn.style.opacity = "1";
            }}
            onMouseLeave={(e) => {
              const btn = e.currentTarget.querySelector("[data-close-btn]") as HTMLElement;
              if (btn) btn.style.opacity = "0";
            }}
          >
            {/* Hoverable close X on paper panel */}
            <button
              data-close-btn
              onClick={goToFullLibrary}
              title="Close paper"
              style={{
                position: "absolute", top: 10, right: 10, zIndex: 10,
                opacity: 0, transition: "opacity 0.15s ease",
                background: "var(--bg-secondary)", border: "1px solid var(--border)",
                borderRadius: "8px", padding: "4px 6px", cursor: "pointer",
                color: "var(--text-secondary)", display: "flex", alignItems: "center",
                boxShadow: "0 2px 8px rgba(0,0,0,0.12)",
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
            {paperHtml ? (
              <MarkdownReader
                html={paperHtml}
                onSelectionAction={handleSelectionAction}
                darkMode={false}
                highlights={pdfHighlights}
                onChatHighlightClick={handleChatHighlightClick}
              />
            ) : (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  height: "100%",
                  color: "var(--text-secondary)",
                  fontSize: "14px",
                }}
              >
                Select a paper from the library
              </div>
            )}
          </div>
        </Panel>
      </PanelGroup>
      <CollapseHandle
        side="left"
        visible={browseLibraryCollapsed}
        onClick={() => browseLibraryPanelRef.current?.expand()}
        label="Show Library"
        touch={isTablet}
      />
      <CollapseHandle
        side="right"
        visible={browsePdfCollapsed}
        onClick={() => browsePdfPanelRef.current?.expand()}
        label="Show PDF"
        touch={isTablet}
      />
    </div>
  );
}
