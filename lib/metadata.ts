import { PaperMetadata } from "./db";

const CLAUDE_API = "https://api.anthropic.com/v1/messages";

function extractTitle(markdown: string): string {
  const match = markdown.match(/^#\s+(.+)$/m);
  if (match) return match[1].trim().slice(0, 200);
  const firstLine = markdown.split("\n").find((l) => l.trim().length > 0);
  return firstLine?.trim().slice(0, 200) || "Untitled Paper";
}

export async function extractMetadata(
  markdown: string
): Promise<{ title: string } & PaperMetadata> {
  try {
    const snippet = markdown.slice(0, 8000);
    const res = await fetch(CLAUDE_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 512,
        messages: [
          {
            role: "user",
            content: `Extract metadata from this research paper. Return ONLY valid JSON with these fields:
- "title": the paper title (string)
- "authors": comma-separated author names (string)
- "year": publication year as an integer (e.g. 2024). Look for it in the header, date line, copyright notice, or citation info. Never return null if any year appears in the text.
- "abstract": the paper's abstract, first 500 chars (string or null)

Paper text:
${snippet}`,
          },
        ],
      }),
    });

    if (!res.ok) {
      console.error("Haiku metadata extraction failed:", res.status);
      return { title: extractTitle(markdown) };
    }

    const data = await res.json();
    const text = data.content?.[0]?.text || "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.error("No JSON found in Haiku response");
      return { title: extractTitle(markdown) };
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return {
      title: (parsed.title || extractTitle(markdown)).slice(0, 200),
      authors: parsed.authors || undefined,
      year: typeof parsed.year === "number" ? parsed.year : undefined,
      abstract: parsed.abstract?.slice(0, 1000) || undefined,
    };
  } catch (err) {
    console.error("Metadata extraction error:", err);
    return { title: extractTitle(markdown) };
  }
}

export { extractTitle };
