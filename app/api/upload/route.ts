import { NextRequest, NextResponse } from "next/server";
import { savePaper } from "@/lib/db";
import { extractMetadata } from "@/lib/metadata";
import { submitPdf, pollUntilDone, getHtml, getMarkdown } from "@/lib/mathpix";
import { cleanMathpixHtml, cleanMathpixMarkdown, extractToc } from "@/lib/mathpix-cleanup";

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file || file.type !== "application/pdf") {
      return NextResponse.json({ error: "PDF file required" }, { status: 400 });
    }

    const pdfId = await submitPdf(file);
    await pollUntilDone(pdfId);

    const [rawHtml, rawMarkdown] = await Promise.all([
      getHtml(pdfId),
      getMarkdown(pdfId),
    ]);

    const html = cleanMathpixHtml(rawHtml);
    const markdownText = cleanMathpixMarkdown(rawMarkdown);
    const toc = extractToc(html);

    const metadata = await extractMetadata(markdownText);
    const { title, ...paperMeta } = metadata;

    await savePaper(pdfId, title, html, markdownText, paperMeta, toc);

    return NextResponse.json({ html, documentId: pdfId, title, toc });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload failed";
    console.error("Upload error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
