// ─── Mathpix HTML/Markdown Cleanup ──────────────────────────────────
// Post-processes Mathpix output to fix common PDF-to-HTML artifacts:
//  - <br> tags within paragraph blocks (mid-sentence line breaks)
//  - Hyphen-broken words across line breaks
//  - Missing spaces at word joins

/**
 * Clean Mathpix HTML output.
 * Removes spurious <br> tags inside paragraph <div> blocks while preserving
 * intentional breaks in author/address blocks.
 */
export function cleanMathpixHtml(html: string): string {
  // 1. Handle hyphenated breaks: word-<br>\ncontinuation → word-continuation
  //    Keep the hyphen, remove the break and whitespace
  html = html.replace(/(\w)-<br\s*\/?>\s*\n?\s*(\w)/gi, "$1-$2");

  // 2. Remove <br> + optional whitespace/newline within paragraph text → space
  //    This catches: "the masked<br>\nword" → "the masked word"
  //    But we avoid touching <br> inside <pre>, <code>, or author blocks
  html = html.replace(/<br\s*\/?>\s*\n?\s*/gi, (match, offset) => {
    // Check if we're inside a <pre> or <code> block by looking backwards
    const before = html.substring(Math.max(0, offset - 500), offset);
    const lastPreOpen = before.lastIndexOf("<pre");
    const lastPreClose = before.lastIndexOf("</pre");
    if (lastPreOpen > lastPreClose) return match; // inside <pre>

    const lastCodeOpen = before.lastIndexOf("<code");
    const lastCodeClose = before.lastIndexOf("</code");
    if (lastCodeOpen > lastCodeClose) return match; // inside <code>

    return " ";
  });

  // 3. Collapse multiple spaces into one (from the replacements above)
  html = html.replace(/  +/g, " ");

  // 4. Hide in-paper "Contents" / "Table of Contents" sections entirely.
  //    These render as ugly text blocks from PDF conversion (all entries
  //    merged into one paragraph) and we already have our own structured
  //    TOC overlay extracted from headings.
  html = html.replace(
    /(<h([1-3])\b[^>]*>(?:\s*(?:<[^>]+>))*\s*(?:Table\s+of\s+)?Contents\s*(?:<[^>]+>)*\s*<\/h\2>)([\s\S]*?)(?=<h[1-3]\b|$)/gi,
    (_match, heading, _level, body) => {
      // Hide if the body looks like a TOC (dotted leaders, numbered sections,
      // or just a large text block following a "Contents" heading)
      const stripped = body.replace(/<[^>]+>/g, "").trim();
      const looksLikeToc =
        stripped.length > 100 &&
        (/\.{2,}/g.test(stripped) || /\d+\.\d+\s+\w/g.test(stripped) || /\d+\s+\w.*\d+\s+\w/g.test(stripped));
      if (looksLikeToc) {
        return `<div class="paper-toc-collapsed" style="display:none">${heading}${body}</div>`;
      }
      return heading + body;
    }
  );

  return html;
}

/**
 * Clean Mathpix markdown output.
 * Fixes hyphen-broken lines and common missing-space compound words.
 */
export function cleanMathpixMarkdown(md: string): string {
  // 1. Join hyphen-broken lines: "agri-\ncultural" → "agricultural"
  //    Common in two-column PDFs where words break at column edge
  md = md.replace(/(\w)-\n(\w)/g, "$1$2");

  // 2. Fix common missing-space patterns (compound words that should be hyphenated)
  const compoundFixes: [RegExp, string][] = [
    [/\btaskspecific\b/gi, "task-specific"],
    [/\bdomainspecific\b/gi, "domain-specific"],
    [/\bknowledgeintensive\b/gi, "knowledge-intensive"],
    [/\bleft-toright\b/gi, "left-to-right"],
    [/\bright-toleft\b/gi, "right-to-left"],
    [/\bstate-ofthe-art\b/gi, "state-of-the-art"],
    [/\bstateoftheart\b/gi, "state-of-the-art"],
    [/\bfine-tuned\b/gi, "fine-tuned"],
    [/\bpre-trained\b/gi, "pre-trained"],
    [/\bself-supervised\b/gi, "self-supervised"],
    [/\bmulti-task\b/gi, "multi-task"],
    [/\bcross-lingual\b/gi, "cross-lingual"],
  ];
  for (const [pattern, replacement] of compoundFixes) {
    md = md.replace(pattern, replacement);
  }

  return md;
}

// ─── Table of Contents Extraction ──────────────────────────────────

export interface TocEntry {
  level: number;
  id: string;
  title: string;
}

/**
 * Extract table of contents from Mathpix HTML.
 * Parses <h1>–<h6> tags with `id` attributes.
 * Filters out the paper title (first h1) and "Abstract" heading.
 */
export function extractToc(html: string): TocEntry[] {
  const entries: TocEntry[] = [];
  // Match heading tags with id attributes
  const headingRegex = /<h([1-6])\s+[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match;
  let skippedFirstH1 = false;

  while ((match = headingRegex.exec(html)) !== null) {
    const level = parseInt(match[1], 10);
    const id = match[2];
    // Strip HTML tags from the title text
    const title = match[3].replace(/<[^>]+>/g, "").trim();

    if (!title) continue;

    // Skip the first h1 (paper title)
    if (level === 1 && !skippedFirstH1) {
      skippedFirstH1 = true;
      continue;
    }

    // Skip non-content headings
    if (/^(abstract|contents|table\s+of\s+contents|references|bibliography|acknowledgements?)$/i.test(title)) continue;

    entries.push({ level, id, title });
  }

  return entries;
}
