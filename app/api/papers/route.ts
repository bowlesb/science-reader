import { NextRequest, NextResponse } from "next/server";
import { listPapersWithQueue, searchPapers, getPaperHtml, touchPaperOpened, deletePaper } from "@/lib/db";

// GET /api/papers — list all saved papers (with full metadata)
// GET /api/papers?q=attention — full-text search
// GET /api/papers?sort=year&order=desc — sortable
// GET /api/papers?id=xxx — load a specific paper's HTML
export async function GET(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    const q = req.nextUrl.searchParams.get("q");
    const sort = req.nextUrl.searchParams.get("sort") || "created_at";
    const order = req.nextUrl.searchParams.get("order") || "desc";

    if (id) {
      const html = await getPaperHtml(id);
      if (!html) {
        return NextResponse.json({ error: "Paper not found" }, { status: 404 });
      }
      // Update last opened timestamp (fire and forget)
      touchPaperOpened(id).catch(() => {});
      return NextResponse.json({ html, documentId: id });
    }

    if (q && q.trim()) {
      const papers = await searchPapers(q.trim());
      return NextResponse.json({ papers });
    }

    const papers = await listPapersWithQueue(sort, order);
    return NextResponse.json({ papers });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load papers";
    console.error("Papers error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// DELETE /api/papers?id=xxx — delete a paper and all related data
export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id parameter required" }, { status: 400 });
    }
    const deleted = await deletePaper(id);
    if (!deleted) {
      return NextResponse.json({ error: "Paper not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to delete paper";
    console.error("Delete paper error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
