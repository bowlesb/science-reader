"use client";

import { useRef, useEffect, useMemo, FormEvent } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface ChatHistoryItem {
  id: string;
  title: string | null;
  highlight_text: string | null;
  highlight_anchor: string | null;
  message_count: number;
  created_at: string;
  updated_at: string;
}

interface Props {
  messages: ChatMessage[];
  sending: boolean;
  agentStatus?: string | null;
  streamingContent?: string;
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
  onNewChat: () => void;
  chatHistory: ChatHistoryItem[];
  onLoadChat: (chatId: string) => void;
  onHighlightClick: (anchor: string) => void;
  activeChatId: string | null;
  panelView: "chat" | "history";
  onPanelViewChange: (view: "chat" | "history") => void;
  onLibrary?: () => void;
  mobile?: boolean;
}

export type { ChatMessage, ChatHistoryItem };

export default function ChatPanel({
  messages,
  sending,
  agentStatus,
  streamingContent,
  input,
  onInputChange,
  onSubmit,
  onNewChat,
  chatHistory,
  onLoadChat,
  onHighlightClick,
  activeChatId,
  panelView,
  onPanelViewChange,
  onLibrary,
  mobile,
}: Props) {
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = chatMessagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streamingContent, agentStatus]);

  useEffect(() => {
    if (panelView === "chat" && input && !sending) {
      inputRef.current?.focus();
    }
  }, [panelView, input, sending]);

  const markdownComponents: Components = useMemo(
    () => ({
      a: ({ href, children, ...props }) => {
        if (href && href.includes("/api/diagrams/")) {
          return (
            <div style={{ margin: "12px 0" }}>
              <iframe
                src={href}
                title={typeof children === "string" ? children : "Diagram"}
                sandbox="allow-scripts"
                style={{
                  width: "100%",
                  height: "400px",
                  border: "1px solid var(--border)",
                  borderRadius: "8px",
                  background: "var(--bg-primary)",
                }}
              />
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: "inline-block",
                  marginTop: "6px",
                  fontSize: "12px",
                  color: "var(--accent)",
                }}
              >
                Open in new tab
              </a>
            </div>
          );
        }
        return (
          <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
            {children}
          </a>
        );
      },
    }),
    []
  );

  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-primary)",
        overflow: "hidden",
      }}
    >
      {/* Tab bar */}
      <div
        style={{
          display: "flex",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-secondary)",
          flexShrink: 0,
        }}
      >
        <button
          onClick={() => onPanelViewChange("chat")}
          style={{
            padding: mobile ? "10px 16px" : "8px 14px",
            background: "transparent",
            color:
              panelView === "chat"
                ? "var(--accent)"
                : "var(--text-secondary)",
            border: "none",
            borderBottom:
              panelView === "chat"
                ? "2px solid var(--accent)"
                : "2px solid transparent",
            fontSize: mobile ? "14px" : "12px",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          Chat
        </button>
        <button
          onClick={() => onPanelViewChange("history")}
          style={{
            padding: mobile ? "10px 16px" : "8px 14px",
            background: "transparent",
            color:
              panelView === "history"
                ? "var(--accent)"
                : "var(--text-secondary)",
            border: "none",
            borderBottom:
              panelView === "history"
                ? "2px solid var(--accent)"
                : "2px solid transparent",
            fontSize: mobile ? "14px" : "12px",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          History
        </button>
        {onLibrary && !mobile && (
          <button
            onClick={onLibrary}
            style={{
              padding: "8px 14px",
              background: "transparent",
              color: "var(--text-secondary)",
              border: "none",
              borderBottom: "2px solid transparent",
              fontSize: "12px",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Library
          </button>
        )}
      </div>

      {panelView === "chat" ? (
        <>
          {/* Messages */}
          <div
            ref={chatMessagesRef}
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "1rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
            }}
          >
            {messages.length === 0 && (
              <div
                style={{
                  color: "var(--text-secondary)",
                  textAlign: "center",
                  marginTop: "3rem",
                  fontSize: "14px",
                }}
              >
                <p>
                  Ask a question about the paper, or select text and click
                  &quot;Explain&quot;.
                </p>
              </div>
            )}
            {messages.map((m, i) => (
              <div
                key={i}
                style={{
                  padding: "10px 14px",
                  borderRadius: "10px",
                  maxWidth: mobile ? "95%" : "85%",
                  wordBreak: "break-word" as const,
                  alignSelf:
                    m.role === "user" ? "flex-end" : "flex-start",
                  background:
                    m.role === "user"
                      ? "var(--accent)"
                      : "var(--bg-secondary)",
                }}
              >
                <div
                  className="prose prose-sm"
                  style={{ fontSize: "14px" }}
                >
                  <ReactMarkdown
                    remarkPlugins={[remarkMath]}
                    rehypePlugins={[rehypeKatex]}
                    components={markdownComponents}
                  >
                    {m.content}
                  </ReactMarkdown>
                </div>
              </div>
            ))}
            {sending && streamingContent ? (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: "10px",
                  maxWidth: mobile ? "95%" : "85%",
                  wordBreak: "break-word" as const,
                  background: "var(--bg-secondary)",
                  alignSelf: "flex-start",
                }}
              >
                <div
                  className="prose prose-sm"
                  style={{ fontSize: "14px" }}
                >
                  <ReactMarkdown
                    remarkPlugins={[remarkMath]}
                    rehypePlugins={[rehypeKatex]}
                    components={markdownComponents}
                  >
                    {streamingContent}
                  </ReactMarkdown>
                </div>
              </div>
            ) : sending ? (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: "10px",
                  background: "var(--bg-secondary)",
                  alignSelf: "flex-start",
                }}
              >
                <span style={{ color: "var(--text-secondary)" }}>
                  {agentStatus || "Thinking..."}
                </span>
              </div>
            ) : null}
          </div>

          {/* Input */}
          <div
            style={{
              display: "flex",
              gap: "8px",
              padding: "12px",
              borderTop: "1px solid var(--border)",
              flexShrink: 0,
            }}
          >
            <button
              onClick={onNewChat}
              title="New Chat"
              style={{
                background: "transparent",
                color: "var(--text-secondary)",
                border: "1px solid var(--border)",
                borderRadius: "8px",
                padding: "10px 12px",
                fontSize: "14px",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              +
            </button>
            <form
              onSubmit={onSubmit}
              style={{ display: "flex", gap: "8px", flex: 1 }}
            >
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => onInputChange(e.target.value)}
                placeholder="Ask about the paper..."
                disabled={sending}
                style={{
                  flex: 1,
                  background: "var(--bg-secondary)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border)",
                  borderRadius: "8px",
                  padding: "10px 14px",
                  fontSize: "14px",
                  outline: "none",
                }}
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                style={{
                  background: "var(--accent)",
                  color: "white",
                  border: "none",
                  borderRadius: "8px",
                  padding: "10px 18px",
                  fontSize: "14px",
                  cursor: "pointer",
                }}
              >
                Send
              </button>
            </form>
          </div>
        </>
      ) : (
        /* History tab */
        <div style={{ flex: 1, overflowY: "auto", padding: "8px" }}>
          {chatHistory.length === 0 && (
            <div
              style={{
                color: "var(--text-secondary)",
                textAlign: "center",
                marginTop: "3rem",
                fontSize: "14px",
              }}
            >
              No chat history yet
            </div>
          )}
          {chatHistory.map((chat) => (
            <div
              key={chat.id}
              onClick={() => onLoadChat(chat.id)}
              style={{
                padding: "12px 14px",
                margin: "4px 0",
                borderRadius: "8px",
                cursor: "pointer",
                background:
                  activeChatId === chat.id
                    ? "var(--accent-muted)"
                    : "transparent",
                border: "1px solid var(--border)",
                transition: "background 0.15s",
              }}
              onMouseEnter={(e) => {
                if (activeChatId !== chat.id) {
                  (e.currentTarget as HTMLDivElement).style.background =
                    "var(--bg-hover)";
                }
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLDivElement).style.background =
                  activeChatId === chat.id
                    ? "var(--accent-muted)"
                    : "transparent";
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: "8px",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 500,
                      fontSize: "14px",
                      color: "var(--text-primary)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {chat.title || "Untitled Chat"}
                  </div>
                  {chat.highlight_text && (
                    <div
                      style={{
                        fontSize: "12px",
                        color: "var(--accent)",
                        marginTop: "4px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        cursor: chat.highlight_anchor ? "pointer" : "default",
                      }}
                      onClick={(e) => {
                        if (chat.highlight_anchor) {
                          e.stopPropagation();
                          onHighlightClick(chat.highlight_anchor);
                        }
                      }}
                      title={
                        chat.highlight_anchor
                          ? "Click to jump to highlighted text in paper"
                          : undefined
                      }
                    >
                      &quot;{chat.highlight_text.slice(0, 80)}
                      {chat.highlight_text.length > 80 ? "..." : ""}
                      &quot;
                    </div>
                  )}
                </div>
                <div
                  style={{
                    fontSize: "11px",
                    color: "var(--text-secondary)",
                    flexShrink: 0,
                    textAlign: "right",
                  }}
                >
                  <div>{new Date(chat.updated_at).toLocaleDateString()}</div>
                  <div>{chat.message_count} msgs</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
