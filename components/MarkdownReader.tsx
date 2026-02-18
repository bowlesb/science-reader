"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface HighlightInfo {
  text: string;
  chatId: string;
}

export type SelectionAction = "define" | "relevance" | "ingest";

interface Props {
  html: string;
  onSelectionAction: (selectedText: string, action: SelectionAction) => void;
  darkMode: boolean;
  highlights?: HighlightInfo[];
  onChatHighlightClick?: (chatId: string) => void;
  mobile?: boolean;
}

function injectStyles(html: string, darkMode: boolean, mobile?: boolean): string {
  const selectionScript = `
<script>
document.addEventListener('mousedown', function() {
  window.parent.postMessage({ type: 'text-selection-clear' }, '*');
});

function reportSelection() {
  var sel = window.getSelection();
  var text = sel ? sel.toString().trim() : '';
  if (text.length > 2 && sel.rangeCount > 0) {
    var range = sel.getRangeAt(0);
    var rect = range.getBoundingClientRect();
    window.parent.postMessage({
      type: 'text-selection',
      text: text,
      rect: { bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width }
    }, '*');
  }
}

document.addEventListener('mouseup', reportSelection);

// Touch: iOS Safari fires selectionchange when user adjusts selection handles
var selectionTimer = null;
document.addEventListener('selectionchange', function() {
  clearTimeout(selectionTimer);
  selectionTimer = setTimeout(function() {
    var sel = window.getSelection();
    var text = sel ? sel.toString().trim() : '';
    if (text.length > 2) {
      reportSelection();
    } else {
      window.parent.postMessage({ type: 'text-selection-clear' }, '*');
    }
  }, 300);
});

// Helper: find and wrap text in a span
function highlightText(searchText, className, style, chatId) {
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
  var node;
  while (node = walker.nextNode()) {
    var idx = node.textContent.indexOf(searchText);
    if (idx !== -1) {
      var range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, Math.min(idx + searchText.length, node.textContent.length));
      var mark = document.createElement('span');
      mark.className = className;
      mark.style.cssText = style;
      if (chatId) {
        mark.setAttribute('data-chat-id', chatId);
        mark.style.cursor = 'pointer';
        mark.addEventListener('click', function(evt) {
          evt.stopPropagation();
          window.parent.postMessage({ type: 'highlight-click', chatId: chatId }, '*');
        });
      }
      range.surroundContents(mark);
      return mark;
    }
  }
  return null;
}

// Listen for messages from parent
window.addEventListener('message', function(e) {
  if (!e.data) return;

  // Scroll to specific text (temporary highlight for navigation)
  if (e.data.type === 'scroll-to-text' && e.data.text) {
    // Remove previous temporary highlights only
    document.querySelectorAll('.paper-highlight').forEach(function(el) {
      var parent = el.parentNode;
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    });
    var mark = highlightText(
      e.data.text,
      'paper-highlight',
      'background: rgba(99,102,241,0.3); border-radius: 2px; padding: 1px 0;',
      null
    );
    if (mark) mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // Apply persistent highlights for all chat anchors
  if (e.data.type === 'highlight-persistent' && e.data.highlights) {
    // Remove old persistent highlights
    document.querySelectorAll('.paper-highlight-persistent').forEach(function(el) {
      var parent = el.parentNode;
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    });
    e.data.highlights.forEach(function(h) {
      highlightText(
        h.text,
        'paper-highlight-persistent',
        'background: rgba(99,102,241,0.12); border-radius: 2px; padding: 1px 0; border-bottom: 2px dotted rgba(99,102,241,0.5);',
        h.chatId
      );
    });
  }

  // Force scroll recalculation after parent container resize
  if (e.data.type === 'refresh-scroll') {
    var prev = document.documentElement.scrollTop;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(function() {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      document.documentElement.scrollTop = prev;
    });
  }
});
</script>`;

  const darkStyles = `
<style id="dark-mode-override">
  html, body {
    background: #141414 !important;
    color: #e4e4e7 !important;
    padding: 20px !important;
    overflow-y: auto !important;
  }
  *, *::before, *::after {
    color: #e4e4e7 !important;
    border-color: #52525b !important;
  }
  h1, h2, h3, h4, h5, h6 { color: #f4f4f5 !important; }
  a { color: #818cf8 !important; }
  table, table * { background-color: transparent !important; }
  table { background: #1a1a2e !important; }
  th, thead td { background: #27272a !important; color: #f4f4f5 !important; }
  pre, code { background: #1a1a2e !important; }
  blockquote { border-left-color: #6366f1 !important; }
  hr { border-color: #3f3f46 !important; }
  img { max-width: 100% !important; border-radius: 8px; }
  svg path, svg rect, svg line, svg circle, svg polygon { fill: #e4e4e7 !important; }
  svg path[fill="none"] { fill: none !important; }
  svg path[stroke="none"], svg rect[stroke="none"] { stroke: none !important; }
  svg text { fill: #e4e4e7 !important; }
  ::selection { background: #6366f1 !important; color: white !important; }
</style>
<script>
function applyDarkMode() {
  document.querySelectorAll('svg path:not([fill="none"])').forEach(function(el) {
    el.setAttribute('fill', '#e4e4e7');
  });
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function() { setTimeout(applyDarkMode, 500); });
} else {
  setTimeout(applyDarkMode, 500);
}
new MutationObserver(applyDarkMode).observe(document.documentElement, { childList: true, subtree: true });
</script>`;

  const mobileStyles = `
<style id="mobile-responsive">
  *, *::before, *::after {
    box-sizing: border-box !important;
  }
  html {
    padding: 0 !important;
    margin: 0 !important;
    overflow-x: hidden !important;
    width: 100% !important;
  }
  body {
    width: 100% !important;
    max-width: 100% !important;
    overflow-x: hidden !important;
    padding: 10px !important;
    margin: 0 !important;
    font-size: 17px !important;
    line-height: 1.6 !important;
    word-wrap: break-word !important;
    overflow-wrap: break-word !important;
  }
  /* Force all containers to fill available width, preserve auto-centering */
  body * {
    max-width: 100% !important;
    padding-left: 0 !important;
    padding-right: 0 !important;
  }
  /* Make wrapper/container divs fill full width */
  body > div, body > section, body > article, body > main,
  body > div > div, body > section > div, body > article > div {
    width: 100% !important;
    max-width: 100% !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
  }
  /* Restore internal cell padding for tables */
  td, th { padding: 4px 6px !important; }
  /* Restore code block padding */
  pre { padding: 8px !important; overflow-x: auto !important; font-size: 0.8em !important; }
  code { padding: 1px 3px !important; }
  pre code { padding: 0 !important; }
  h1 { font-size: 1.4em !important; }
  h2 { font-size: 1.25em !important; }
  h3 { font-size: 1.1em !important; }
  p, li, td, th, dd, dt { font-size: 1em !important; line-height: 1.6 !important; }
  img { max-width: 100% !important; height: auto !important; }
  table { display: block !important; overflow-x: auto !important; font-size: 0.85em !important; }
  svg { max-width: 100% !important; height: auto !important; }
  .katex-display { overflow-x: auto !important; overflow-y: hidden !important; padding: 4px 0 !important; }
  /* Visible scrollbar on mobile */
  html { scrollbar-width: thin; scrollbar-color: #888 transparent; }
  ::-webkit-scrollbar { width: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #888; border-radius: 3px; }
</style>`;

  const lightStyles = `
<style id="light-mode-tweaks">
  html, body { overflow-y: auto !important; }
  body { padding: 20px !important; }
  img { max-width: 100% !important; }
  ::selection { background: #6366f1 !important; color: white !important; }
</style>`;

  const injection = (darkMode ? darkStyles : lightStyles) + (mobile ? mobileStyles : "") + selectionScript;

  const bodyClose = /<\/body>/i;
  const htmlClose = /<\/html>/i;
  if (bodyClose.test(html)) {
    return html.replace(bodyClose, injection + "</body>");
  }
  if (htmlClose.test(html)) {
    return html.replace(htmlClose, injection + "</html>");
  }
  return html + injection;
}

export default function MarkdownReader({
  html,
  onSelectionAction,
  darkMode,
  highlights,
  onChatHighlightClick,
  mobile,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [selectionPos, setSelectionPos] = useState<{ top: number; left: number } | null>(null);

  const handleAction = useCallback((action: SelectionAction) => {
    if (selection) {
      onSelectionAction(selection, action);
      setSelection(null);
      setSelectionPos(null);
    }
  }, [selection, onSelectionAction]);

  // After container resize, force iframe to recalculate scroll.
  // Uses direct DOM manipulation (no React state) to avoid re-renders during drag.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(() => {
      // Debounce: only fire after resize settles (end of drag)
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        const iframe = iframeRef.current;
        if (iframe?.contentWindow) {
          iframe.contentWindow.postMessage({ type: "refresh-scroll" }, "*");
        }
      }, 100);
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, []);

  // Send persistent highlights to iframe
  const sendHighlights = useCallback(() => {
    const iframe = iframeRef.current;
    if (iframe?.contentWindow && highlights && highlights.length > 0) {
      iframe.contentWindow.postMessage(
        { type: "highlight-persistent", highlights },
        "*"
      );
    }
  }, [highlights]);

  // Re-send when highlights change
  useEffect(() => {
    sendHighlights();
  }, [sendHighlights]);

  // On iframe load, send highlights after content is ready
  const handleIframeLoad = useCallback(() => {
    setTimeout(sendHighlights, 150);
  }, [sendHighlights]);

  useEffect(() => {
    function handleMessage(e: MessageEvent) {
      if (e.data?.type === "text-selection-clear") {
        setSelection(null);
        setSelectionPos(null);
        return;
      }
      if (e.data?.type === "text-selection" && e.data.text) {
        setSelection(e.data.text);
        // Position buttons below the selection, relative to the iframe
        if (e.data.rect && iframeRef.current) {
          const iframeRect = iframeRef.current.getBoundingClientRect();
          const containerRect = containerRef.current?.getBoundingClientRect();
          if (containerRect) {
            const top = iframeRect.top - containerRect.top + e.data.rect.bottom + 6;
            const left = iframeRect.left - containerRect.left + e.data.rect.left;
            setSelectionPos({ top, left });
          }
        }
      }
      if (e.data?.type === "highlight-click" && e.data.chatId && onChatHighlightClick) {
        onChatHighlightClick(e.data.chatId);
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onChatHighlightClick]);

  const srcDoc = injectStyles(html, darkMode, mobile);

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        height: "100%",
        overflow: "hidden",
      }}
    >
      {selection && selectionPos && (
        <div
          className={mobile ? "mobile-selection-actions" : undefined}
          style={{
            position: "absolute",
            top: selectionPos.top,
            left: Math.max(4, Math.min(selectionPos.left, (containerRef.current?.offsetWidth ?? 300) - 200)),
            zIndex: 10,
            display: "flex",
            flexDirection: "row",
            gap: mobile ? "4px" : "5px",
            maxWidth: "calc(100% - 8px)",
          }}
        >
          <button onClick={() => handleAction("define")} style={{
            ...actionBtnStyle,
            ...(mobile ? { padding: "4px 8px", fontSize: "11px" } : {}),
          }}>
            Define
          </button>
          <button onClick={() => handleAction("relevance")} style={{
            ...actionBtnStyle,
            ...(mobile ? { padding: "4px 8px", fontSize: "11px" } : {}),
          }}>
            Relevance
          </button>
          <button
            onClick={() => handleAction("ingest")}
            style={{
              ...actionBtnStyle,
              background: "#10b981",
              ...(mobile ? { padding: "4px 8px", fontSize: "11px" } : {}),
            }}
          >
            Ingest
          </button>
        </div>
      )}
      <iframe
        ref={iframeRef}
        onLoad={handleIframeLoad}
        onMouseEnter={() => iframeRef.current?.focus()}
        tabIndex={-1}
        srcDoc={srcDoc}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          border: "none",
          background: darkMode ? "#141414" : "#ffffff",
        }}
        sandbox="allow-scripts"
        title="Paper"
      />
    </div>
  );
}

const actionBtnStyle: React.CSSProperties = {
  background: "#6366f1",
  color: "white",
  border: "none",
  borderRadius: "8px",
  padding: "5px 12px",
  fontSize: "12px",
  cursor: "pointer",
  boxShadow: "0 2px 12px rgba(0,0,0,0.25)",
  whiteSpace: "nowrap",
};
