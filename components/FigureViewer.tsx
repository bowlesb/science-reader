"use client";

import { useState, useEffect, useCallback, useRef } from "react";

export interface Figure {
  id: string;
  figure_number: string | null;
  src: string;
  caption: string | null;
  context: string | null;
  sort_index: number;
}

interface Props {
  paperId: string;
  darkMode: boolean;
  mobile?: boolean;
  onClose: () => void;
  onScrollToFigure?: (figureContext: string) => void;
}

export default function FigureViewer({
  paperId,
  darkMode,
  mobile,
  onClose,
  onScrollToFigure,
}: Props) {
  const [figures, setFigures] = useState<Figure[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [imageScale, setImageScale] = useState(1);
  const [imageOffset, setImageOffset] = useState({ x: 0, y: 0 });
  const [isPinching, setIsPinching] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const lastTouchDist = useRef<number | null>(null);
  const lastTouchCenter = useRef<{ x: number; y: number } | null>(null);
  const imageContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/papers/${paperId}/figures`);
        const data = await res.json();
        setFigures(data.figures || []);
      } catch {
        /* ignore */
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [paperId]);

  // Reset zoom when changing figure
  const selectFigure = useCallback((index: number | null) => {
    setSelectedIndex(index);
    setImageScale(1);
    setImageOffset({ x: 0, y: 0 });
    setCaptionExpanded(false);
  }, []);

  // Pinch-to-zoom handlers
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      setIsPinching(true);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      lastTouchDist.current = Math.hypot(dx, dy);
      lastTouchCenter.current = {
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
      };
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches.length === 2 && lastTouchDist.current !== null) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const scaleDelta = dist / lastTouchDist.current;
        lastTouchDist.current = dist;

        setImageScale((prev) => Math.max(0.5, Math.min(5, prev * scaleDelta)));

        // Pan with center point movement
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (lastTouchCenter.current) {
          setImageOffset((prev) => ({
            x: prev.x + (cx - lastTouchCenter.current!.x),
            y: prev.y + (cy - lastTouchCenter.current!.y),
          }));
        }
        lastTouchCenter.current = { x: cx, y: cy };
      } else if (e.touches.length === 1 && imageScale > 1 && !isPinching) {
        // Single-finger pan when zoomed in
        const touch = e.touches[0];
        setImageOffset((prev) => ({
          x: prev.x + (touch.clientX - (lastTouchCenter.current?.x ?? touch.clientX)),
          y: prev.y + (touch.clientY - (lastTouchCenter.current?.y ?? touch.clientY)),
        }));
        lastTouchCenter.current = { x: touch.clientX, y: touch.clientY };
      }
    },
    [imageScale, isPinching]
  );

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      lastTouchDist.current = null;
      setIsPinching(false);
    }
    if (e.touches.length === 0) {
      lastTouchCenter.current = null;
    }
  }, []);

  // Double-tap to toggle zoom
  const lastTapTime = useRef(0);
  const handleDoubleTap = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return;
      const now = Date.now();
      if (now - lastTapTime.current < 300) {
        e.preventDefault();
        if (imageScale > 1) {
          setImageScale(1);
          setImageOffset({ x: 0, y: 0 });
        } else {
          setImageScale(2.5);
          // Zoom toward tap point
          const touch = e.touches[0];
          const rect = imageContainerRef.current?.getBoundingClientRect();
          if (rect) {
            setImageOffset({
              x: -(touch.clientX - rect.left - rect.width / 2) * 1.5,
              y: -(touch.clientY - rect.top - rect.height / 2) * 1.5,
            });
          }
        }
      }
      lastTapTime.current = now;
    },
    [imageScale]
  );

  // Scroll wheel zoom for desktop
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setImageScale((prev) => Math.max(0.5, Math.min(5, prev * delta)));
  }, []);

  const bg = darkMode ? "#0f0f0f" : "#ffffff";
  const textColor = darkMode ? "#e4e4e7" : "#18181b";
  const textSecondary = darkMode ? "#a1a1aa" : "#71717a";
  const borderColor = darkMode ? "#27272a" : "#e4e4e7";
  const cardBg = darkMode ? "#1a1a1e" : "#f4f4f5";

  if (loading) {
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 50,
          background: bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: textSecondary,
        }}
      >
        Loading figures...
      </div>
    );
  }

  // Full-screen single figure view with zoom
  if (selectedIndex !== null && figures[selectedIndex]) {
    const fig = figures[selectedIndex];
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 50,
          background: darkMode ? "#000" : "#fff",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Header bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: mobile ? "env(safe-area-inset-top, 8px) 12px 8px 12px" : "8px 16px",
            borderBottom: `1px solid ${borderColor}`,
            background: bg,
            flexShrink: 0,
            minHeight: 44,
          }}
        >
          <button
            onClick={() => selectFigure(null)}
            style={{
              background: "transparent",
              border: "none",
              color: "#6366f1",
              fontSize: "14px",
              fontWeight: 500,
              cursor: "pointer",
              padding: "8px 4px",
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            All Figures
          </button>
          <span style={{ color: textSecondary, fontSize: "13px" }}>
            {fig.figure_number ? `Figure ${fig.figure_number}` : `${selectedIndex + 1} / ${figures.length}`}
          </span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {imageScale > 1 && (
              <button
                onClick={() => { setImageScale(1); setImageOffset({ x: 0, y: 0 }); }}
                style={{
                  background: "transparent",
                  border: "none",
                  color: textSecondary,
                  fontSize: "12px",
                  cursor: "pointer",
                  padding: "4px",
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Image area with zoom — takes all remaining space */}
        <div
          ref={imageContainerRef}
          onTouchStart={(e) => { handleDoubleTap(e); handleTouchStart(e); }}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onWheel={handleWheel}
          style={{
            flex: 1,
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: darkMode ? "#000" : "#f8f8f8",
            touchAction: imageScale > 1 ? "none" : "pan-y",
            position: "relative",
          }}
        >
          <img
            src={fig.src}
            alt={fig.caption || `Figure ${fig.figure_number || selectedIndex + 1}`}
            draggable={false}
            style={{
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
              transform: `translate(${imageOffset.x}px, ${imageOffset.y}px) scale(${imageScale})`,
              transformOrigin: "center center",
              transition: isPinching ? "none" : "transform 0.15s ease-out",
              userSelect: "none",
              WebkitUserSelect: "none",
            }}
          />

          {/* Prev / Next arrows overlaid on image */}
          <button
            onClick={() => selectedIndex > 0 && selectFigure(selectedIndex - 1)}
            style={{
              position: "absolute",
              left: 4,
              top: "50%",
              transform: "translateY(-50%)",
              background: darkMode ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.7)",
              border: "none",
              borderRadius: "50%",
              width: 36,
              height: 36,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              opacity: selectedIndex <= 0 ? 0 : 0.8,
              pointerEvents: selectedIndex <= 0 ? "none" : "auto",
              backdropFilter: "blur(4px)",
              color: darkMode ? "#e4e4e7" : "#18181b",
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button
            onClick={() => selectedIndex < figures.length - 1 && selectFigure(selectedIndex + 1)}
            style={{
              position: "absolute",
              right: 4,
              top: "50%",
              transform: "translateY(-50%)",
              background: darkMode ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.7)",
              border: "none",
              borderRadius: "50%",
              width: 36,
              height: 36,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              opacity: selectedIndex >= figures.length - 1 ? 0 : 0.8,
              pointerEvents: selectedIndex >= figures.length - 1 ? "none" : "auto",
              backdropFilter: "blur(4px)",
              color: darkMode ? "#e4e4e7" : "#18181b",
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 6 15 12 9 18" />
            </svg>
          </button>

          {/* Zoom hint — only when not zoomed */}
          {imageScale <= 1 && !captionExpanded && (
            <div style={{
              position: "absolute",
              bottom: (fig.caption || (!mobile && fig.context)) ? 56 : 12,
              left: "50%",
              transform: "translateX(-50%)",
              background: darkMode ? "rgba(0,0,0,0.7)" : "rgba(255,255,255,0.8)",
              borderRadius: "8px",
              padding: "4px 10px",
              fontSize: "11px",
              color: textSecondary,
              backdropFilter: "blur(8px)",
              pointerEvents: "none",
            }}>
              {mobile ? "Pinch to zoom · Double-tap to enlarge" : "Scroll to zoom"}
            </div>
          )}

          {/* Caption peek bar — always visible at bottom of image area if there's text */}
          {(fig.caption || (!mobile && fig.context)) && !captionExpanded && (
            <button
              onClick={() => setCaptionExpanded(true)}
              style={{
                position: "absolute",
                bottom: 0,
                left: 0,
                right: 0,
                background: darkMode ? "rgba(0,0,0,0.85)" : "rgba(255,255,255,0.92)",
                backdropFilter: "blur(12px)",
                WebkitBackdropFilter: "blur(12px)",
                border: "none",
                borderTop: `1px solid ${darkMode ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.08)"}`,
                padding: mobile ? "10px 16px" : "10px 24px",
                cursor: "pointer",
                textAlign: "left",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{
                  margin: 0,
                  fontSize: "13px",
                  lineHeight: 1.4,
                  color: textColor,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}>
                  {fig.caption || fig.context || ""}
                </p>
              </div>
              <svg
                width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke={textSecondary} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                style={{ flexShrink: 0 }}
              >
                <polyline points="18 15 12 9 6 15" />
              </svg>
            </button>
          )}
        </div>

        {/* Expanded caption sheet — overlays bottom portion of screen */}
        {captionExpanded && (fig.caption || (!mobile && fig.context)) && (
          <div
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              maxHeight: "60vh",
              background: darkMode ? "rgba(15,15,15,0.97)" : "rgba(255,255,255,0.97)",
              backdropFilter: "blur(16px)",
              WebkitBackdropFilter: "blur(16px)",
              borderTop: `1px solid ${borderColor}`,
              borderRadius: "16px 16px 0 0",
              boxShadow: "0 -4px 24px rgba(0,0,0,0.15)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              zIndex: 5,
            }}
          >
            {/* Drag handle + collapse button */}
            <div
              onClick={() => setCaptionExpanded(false)}
              style={{
                padding: "8px 16px 4px",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                flexShrink: 0,
              }}
            >
              <div style={{
                width: 36,
                height: 4,
                borderRadius: 2,
                background: darkMode ? "#3f3f46" : "#d4d4d8",
                marginBottom: 8,
              }} />
            </div>

            {/* Scrollable caption content */}
            <div style={{
              flex: 1,
              overflowY: "auto",
              padding: mobile ? "0 16px 16px" : "0 24px 20px",
              WebkitOverflowScrolling: "touch",
            }}>
              {/* Figure label */}
              <div style={{
                fontSize: "12px",
                fontWeight: 600,
                color: "#6366f1",
                marginBottom: 6,
                textTransform: "uppercase",
                letterSpacing: "0.3px",
              }}>
                {fig.figure_number ? `Figure ${fig.figure_number}` : `Figure ${selectedIndex + 1}`}
              </div>

              {/* Caption */}
              {fig.caption && (
                <p style={{
                  margin: "0 0 12px 0",
                  fontSize: "15px",
                  lineHeight: 1.6,
                  color: textColor,
                }}>
                  {fig.caption}
                </p>
              )}

              {/* Context passage — desktop/tablet only */}
              {!mobile && fig.context && (
                <div style={{
                  borderTop: `1px solid ${borderColor}`,
                  paddingTop: 10,
                }}>
                  <div style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    color: textSecondary,
                    marginBottom: 4,
                    textTransform: "uppercase",
                    letterSpacing: "0.3px",
                  }}>
                    Surrounding text
                  </div>
                  <p style={{
                    margin: 0,
                    fontSize: "13px",
                    lineHeight: 1.5,
                    color: textSecondary,
                  }}>
                    {fig.context}
                  </p>
                </div>
              )}

              {/* "Go to in paper" action */}
              {onScrollToFigure && (fig.caption || fig.context) && (
                <button
                  onClick={() => {
                    const searchText = (fig.caption || fig.context || "").slice(0, 80);
                    onScrollToFigure(searchText);
                  }}
                  style={{
                    marginTop: 14,
                    background: darkMode ? "#1e1e2e" : "#f0f0ff",
                    border: `1px solid ${darkMode ? "#3f3f60" : "#c7c7f0"}`,
                    borderRadius: "10px",
                    padding: "10px 14px",
                    cursor: "pointer",
                    color: "#6366f1",
                    fontSize: "14px",
                    fontWeight: 500,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    width: "100%",
                    justifyContent: "center",
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  Go to figure in paper
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Gallery view — grid of figure thumbnails
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        background: bg,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: mobile ? "env(safe-area-inset-top, 8px) 12px 8px 12px" : "12px 20px",
          borderBottom: `1px solid ${borderColor}`,
          flexShrink: 0,
          minHeight: 44,
        }}
      >
        <div>
          <h2 style={{
            margin: 0,
            fontSize: "17px",
            fontWeight: 600,
            color: textColor,
          }}>
            Figures
          </h2>
          <span style={{ fontSize: "12px", color: textSecondary }}>
            {figures.length} figure{figures.length !== 1 ? "s" : ""} found
          </span>
        </div>
        <button
          onClick={onClose}
          style={{
            background: "transparent",
            border: "none",
            cursor: "pointer",
            color: textSecondary,
            padding: "8px",
            display: "flex",
            alignItems: "center",
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Figure list */}
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: mobile ? "8px" : "12px 20px",
          WebkitOverflowScrolling: "touch",
        }}
      >
        {figures.length === 0 ? (
          <div style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            height: "60%",
            color: textSecondary,
            fontSize: "14px",
            textAlign: "center",
            padding: "20px",
          }}>
            No figures found in this paper.<br />
            Figures are automatically extracted from images in the PDF.
          </div>
        ) : (
          <div style={{
            display: "grid",
            gridTemplateColumns: mobile ? "1fr" : "repeat(auto-fill, minmax(280px, 1fr))",
            gap: mobile ? "8px" : "12px",
          }}>
            {figures.map((fig, i) => (
              <button
                key={fig.id}
                onClick={() => selectFigure(i)}
                style={{
                  background: cardBg,
                  border: `1px solid ${borderColor}`,
                  borderRadius: "12px",
                  padding: 0,
                  cursor: "pointer",
                  overflow: "hidden",
                  textAlign: "left",
                  display: "flex",
                  flexDirection: "column",
                  transition: "transform 0.1s, box-shadow 0.1s",
                }}
              >
                {/* Thumbnail */}
                <div style={{
                  width: "100%",
                  height: mobile ? "160px" : "180px",
                  overflow: "hidden",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: darkMode ? "#111" : "#fafafa",
                }}>
                  <img
                    src={fig.src}
                    alt={fig.caption || `Figure ${fig.figure_number || i + 1}`}
                    loading="lazy"
                    style={{
                      maxWidth: "100%",
                      maxHeight: "100%",
                      objectFit: "contain",
                    }}
                  />
                </div>
                {/* Label + caption */}
                <div style={{ padding: "10px 12px" }}>
                  <div style={{
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#6366f1",
                    marginBottom: fig.caption ? 4 : 0,
                  }}>
                    {fig.figure_number ? `Figure ${fig.figure_number}` : `Figure ${i + 1}`}
                  </div>
                  {fig.caption && (
                    <div style={{
                      fontSize: "12px",
                      color: textSecondary,
                      lineHeight: 1.4,
                      display: "-webkit-box",
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}>
                      {fig.caption}
                    </div>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const navBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "none",
  cursor: "pointer",
  padding: "8px",
  display: "flex",
  alignItems: "center",
  gap: 4,
  fontSize: "14px",
  fontWeight: 500,
};
