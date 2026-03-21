// ─── Figure Extraction from Mathpix HTML ────────────────────────────
// Extracts figures (images + captions + surrounding context) from
// Mathpix-converted paper HTML.

export interface ExtractedFigure {
  /** Figure number if detected (e.g. "1", "2a"), null otherwise */
  figureNumber: string | null;
  /** The <img> src (CDN URL or data URI) */
  src: string;
  /** Caption text (e.g. "Figure 1: Overview of the architecture") */
  caption: string | null;
  /** Surrounding paragraph text for context */
  context: string | null;
  /** Order of appearance in the document (0-based) */
  index: number;
}

/**
 * Extract figures from Mathpix HTML output.
 *
 * Mathpix typically outputs images as:
 * - <img> tags with CDN URLs or base64 data URIs
 * - Sometimes wrapped in <figure> elements
 * - Captions in nearby <p>, <figcaption>, or <div> elements
 * - Figure labels like "Figure 1:", "Fig. 1:", "FIGURE 1." in caption text
 */
export function extractFigures(html: string): ExtractedFigure[] {
  const figures: ExtractedFigure[] = [];
  const processedSrcs = new Set<string>();
  let match;

  // Strategy 1: Mathpix-style <div class="figure_img"> + <div class="caption_figure">
  // This is the most common pattern in Mathpix output. The figure_img div contains
  // the <img>, and the caption_figure div follows with the caption text.
  const mathpixFigureRegex =
    /<div\s+class="figure_img"[^>]*>([\s\S]*?)<\/div>\s*<div\s+class="caption_figure"[^>]*>([\s\S]*?)<\/div>/gi;

  while ((match = mathpixFigureRegex.exec(html)) !== null) {
    const imgBlock = match[1];
    const captionBlock = match[2];
    const imgMatch = imgBlock.match(/<img[^>]+src="([^"]+)"[^>]*>/i);
    if (!imgMatch) continue;

    const src = decodeHtmlEntities(imgMatch[1]);
    if (isLikelyIcon(src, imgBlock)) continue;
    processedSrcs.add(src);

    const caption = stripHtml(captionBlock).trim() || null;
    const figNum = caption ? extractFigureNumber(caption) : null;

    figures.push({
      figureNumber: figNum,
      src,
      caption,
      context: getContext(html, match.index!, 300),
      index: figures.length,
    });
  }

  // Strategy 2: Find <figure> elements with <img> and <figcaption>
  const figureBlockRegex = /<figure[^>]*>([\s\S]*?)<\/figure>/gi;

  while ((match = figureBlockRegex.exec(html)) !== null) {
    const block = match[1];
    const imgMatch = block.match(/<img[^>]+src="([^"]+)"[^>]*>/i);
    if (!imgMatch) continue;

    const src = decodeHtmlEntities(imgMatch[1]);
    if (processedSrcs.has(src)) continue;
    if (isLikelyIcon(src, block)) continue;
    processedSrcs.add(src);

    const captionMatch = block.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i);
    const caption = captionMatch ? stripHtml(captionMatch[1]).trim() : null;
    const figNum = caption ? extractFigureNumber(caption) : null;

    figures.push({
      figureNumber: figNum,
      src,
      caption,
      context: getContext(html, match.index!, 300),
      index: figures.length,
    });
  }

  // Strategy 3: Find standalone <img> tags not already captured
  const imgRegex = /<img[^>]+src="([^"]+)"[^>]*>/gi;
  while ((match = imgRegex.exec(html)) !== null) {
    const src = decodeHtmlEntities(match[1]);
    if (processedSrcs.has(src)) continue;

    // Get surrounding text to find captions
    const surroundingText = html.substring(
      Math.max(0, match.index - 500),
      Math.min(html.length, match.index + match[0].length + 500)
    );

    if (isLikelyIcon(src, surroundingText)) continue;
    processedSrcs.add(src);

    // Look for caption-like text near the image
    const caption = findNearbyCaption(html, match.index, match[0].length);
    const figNum = caption ? extractFigureNumber(caption) : null;

    figures.push({
      figureNumber: figNum,
      src,
      caption,
      context: getContext(html, match.index, 300),
      index: figures.length,
    });
  }

  return figures;
}

/** Strip HTML tags from a string */
function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

/** Decode common HTML entities in URLs (e.g. &amp; → &) */
function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"');
}

/** Check if an image is likely a tiny icon/logo rather than a figure */
function isLikelyIcon(src: string, surroundingHtml: string): boolean {
  // Check for tiny inline images by looking at width/height attributes
  const sizeMatch = surroundingHtml.match(
    /<img[^>]*src="[^"]*"[^>]*(?:width|height)="(\d+)"/i
  );
  if (sizeMatch && parseInt(sizeMatch[1]) < 30) return true;

  // Check Mathpix CDN URL parameters for small crop dimensions
  // e.g. ?height=46&width=77 — both dimensions must be small
  const urlHeight = src.match(/[?&]height=(\d+)/i);
  const urlWidth = src.match(/[?&]width=(\d+)/i);
  if (urlHeight && urlWidth) {
    const h = parseInt(urlHeight[1]);
    const w = parseInt(urlWidth[1]);
    if (h < 80 && w < 80) return true;
  }

  // Skip common icon patterns
  if (/icon|logo|badge|favicon|avatar/i.test(src)) return true;

  // Very short data URIs are likely tiny images
  if (src.startsWith("data:") && src.length < 200) return true;

  return false;
}

/** Extract figure number from caption text */
function extractFigureNumber(text: string): string | null {
  // Match patterns like: "Figure 1", "Fig. 2a", "FIGURE 3:", "Figure S1"
  const match = text.match(
    /(?:figure|fig\.?)\s*([S]?\d+[a-z]?)/i
  );
  return match ? match[1] : null;
}

/** Find caption text near an image in the HTML */
function findNearbyCaption(
  html: string,
  imgIndex: number,
  imgLength: number
): string | null {
  // Look in a window after the image (captions usually follow)
  const afterStart = imgIndex + imgLength;
  const afterWindow = html.substring(afterStart, afterStart + 800);

  // Look for caption patterns in nearby elements
  const captionPatterns = [
    // Mathpix caption_figure div (most reliable)
    /<div\s+class="caption_figure"[^>]*>([\s\S]*?)<\/div>/i,
    // <p> or <div> containing "Figure N:"
    /<(?:p|div|span)[^>]*>([\s\S]*?(?:figure|fig\.?)\s*[S]?\d+[a-z]?[\s:.]\s*[\s\S]*?)<\/(?:p|div|span)>/i,
    // Bold figure label followed by text
    /<(?:b|strong)[^>]*>((?:figure|fig\.?)\s*[S]?\d+[a-z]?[:.]\s*)<\/(?:b|strong)>\s*([\s\S]*?)(?:<\/p>|<\/div>|<br|<\/td>)/i,
  ];

  for (const pattern of captionPatterns) {
    const m = afterWindow.match(pattern);
    if (m) {
      const rawCaption = m[2] ? stripHtml(m[1] + m[2]) : stripHtml(m[1]);
      if (rawCaption.length > 5 && rawCaption.length < 1000) {
        return rawCaption;
      }
    }
  }

  // Also look before the image (some papers put captions above)
  const beforeWindow = html.substring(
    Math.max(0, imgIndex - 600),
    imgIndex
  );
  for (const pattern of captionPatterns) {
    const m = beforeWindow.match(pattern);
    if (m) {
      const rawCaption = m[2] ? stripHtml(m[1] + m[2]) : stripHtml(m[1]);
      if (rawCaption.length > 5 && rawCaption.length < 1000) {
        return rawCaption;
      }
    }
  }

  return null;
}

/** Get surrounding text context (stripped of HTML) for a position in the document */
function getContext(html: string, position: number, radius: number): string | null {
  const start = Math.max(0, position - radius);
  const end = Math.min(html.length, position + radius);
  const raw = html.substring(start, end);
  const text = stripHtml(raw).trim();
  return text.length > 20 ? text.slice(0, 500) : null;
}
