import { NextRequest, NextResponse } from "next/server";
import { listChats } from "@/lib/db";

// GET /api/chats?paperId=xxx — list chats for a paper
export async function GET(req: NextRequest) {
  try {
    const paperId = req.nextUrl.searchParams.get("paperId");
    if (!paperId) {
      return NextResponse.json(
        { error: "paperId is required" },
        { status: 400 }
      );
    }

    const chats = await listChats(paperId);
    return NextResponse.json({ chats });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to list chats";
    console.error("Chats error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
