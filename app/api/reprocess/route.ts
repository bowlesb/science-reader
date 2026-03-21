import { NextResponse } from "next/server";
import { getAllPapersForReprocess, updatePaperContent, saveFigures } from "@/lib/db";
import { cleanMathpixHtml, cleanMathpixMarkdown, extractToc } from "@/lib/mathpix-cleanup";
import { extractFigures } from "@/lib/figure-extraction";

// POST /api/reprocess — re-clean all existing papers' HTML/markdown and extract TOC
export async function POST() {
  try {
    const papers = await getAllPapersForReprocess();
    let processed = 0;

    for (const paper of papers) {
      const html = cleanMathpixHtml(paper.html);
      const markdown = cleanMathpixMarkdown(paper.markdown);
      const toc = extractToc(html);

      await updatePaperContent(paper.id, html, markdown, toc.length > 0 ? toc : null);

      // Extract and save figures
      const figures = extractFigures(html);
      if (figures.length > 0) {
        await saveFigures(paper.id, figures);
      }

      processed++;
    }

    return NextResponse.json({ ok: true, processed });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Reprocess failed";
    console.error("Reprocess error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
