import { NextRequest, NextResponse } from "next/server";
import { tavily } from "@tavily/core";
import {
  getPaperMarkdown,
  createChat,
  addChatMessage,
  logCacheUsage,
  searchPapers,
  saveDiagram,
} from "@/lib/db";
import { searchAndIngestPaper } from "@/lib/paper-search";

const CLAUDE_API = "https://api.anthropic.com/v1/messages";
const CLAUDE_MODEL = "claude-sonnet-4-5-20250929";
const CLAUDE_FALLBACK_MODEL = "claude-haiku-4-5-20251001";
const MAX_STEPS = 5;

const TAVILY_KEY = process.env.TAVILY_API_KEY;
if (!TAVILY_KEY) {
  console.error("[Tavily] TAVILY_API_KEY is not set!");
} else {
  console.log(
    `[Tavily] API key loaded (${TAVILY_KEY.slice(0, 8)}...${TAVILY_KEY.slice(-4)})`
  );
}
const tvly = tavily({ apiKey: TAVILY_KEY! });

const SYSTEM_PROMPT = `You are a rigorous ML Researcher. You have access to the full text of the paper below.

You MUST use the tavily_search tool whenever the user's question involves:
- External context not found in the paper (e.g., "Compare this to LLaMA 3", "Check this citation")
- Any specific year, date, or time period (e.g., "2026", "latest", "recent", "this year", "what's new")
- Current state-of-the-art, recent developments, or follow-up work
- Verifying factual claims, benchmarks, or metrics against external sources
Never say you lack access to recent information — always search first. Never guess specific values.

If the user asks you to ingest, add, or read a specific paper, use the ingest_paper tool to find and queue it for ingestion.

You can search the user's paper library using the search_library tool. Use it when the user asks about related papers, similar work, or what else in their library covers a topic. Extract key terms, method names, or author names from the current paper and search with specific keywords. You can call search_library multiple times with different queries to cover different aspects (e.g., topic keywords, author names, method names).

You have a create_diagram tool for creating visual explanations. When the user asks for a diagram, visualization, flowchart, architecture overview, or any visual explanation, you MUST call create_diagram. Do NOT describe what you would draw — actually create it.
How it works: you provide body_html content → the server saves it to a database and wraps it in a full HTML page (with Mermaid.js, KaTeX, and CSS already loaded) → it becomes viewable at /api/diagrams/{id}. The tool result returns this URL and a ready-made markdown_link.
Inside body_html you can use: Mermaid diagrams (<pre class="mermaid">), inline SVG, HTML tables, styled divs, and KaTeX math ($ and $$). Do NOT include <html>, <head>, or <body> tags — only the inner content. Keep body_html concise — prefer Mermaid over verbose SVG, use short labels, and avoid redundant wrapper divs.
NEVER put raw HTML, SVG, or Mermaid markup in your chat text. After the tool succeeds, include the markdown_link from the result so the user can view the diagram, and add a brief text summary of what it shows.

When explaining math, use LaTeX format with $ for inline and $$ for display math.
Always ground your answers in the paper's content. Cite specific sections when possible.

Be thorough and detailed in your responses. When discussing methods, architectures, or results, walk through the reasoning step by step rather than summarizing at a high level. Define background terms, concepts, and notation where it would help the reader — even if they didn't explicitly ask — so the explanation is self-contained. For example, if a paper uses "KL divergence" or "cross-attention", briefly explain what these mean in context before diving into how the paper uses them. Prefer longer, more educational responses over terse ones.`;

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface ClaudeContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, string>;
}

interface ClaudeMessage {
  role: "user" | "assistant";
  content: string | ClaudeContentBlock[];
}

interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

const MAX_RETRIES = 3;
const INITIAL_BACKOFF_MS = 5_000;

async function parseClaudeSSE(
  res: Response,
  sseController: ReadableStreamDefaultController
): Promise<{
  content: ClaudeContentBlock[];
  stop_reason: string;
  usage: ClaudeUsage;
}> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const contentBlocks: ClaudeContentBlock[] = [];
  const jsonBuffers = new Map<number, string>();
  let stopReason = "";
  let usage: ClaudeUsage = {};

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr || jsonStr === "[DONE]") continue;

      let data;
      try {
        data = JSON.parse(jsonStr);
      } catch {
        continue;
      }

      switch (data.type) {
        case "message_start":
          usage = data.message?.usage || {};
          break;

        case "content_block_start": {
          const block = data.content_block;
          if (block.type === "text") {
            contentBlocks[data.index] = { type: "text", text: "" };
          } else if (block.type === "tool_use") {
            contentBlocks[data.index] = {
              type: "tool_use",
              id: block.id,
              name: block.name,
              input: {},
            };
            jsonBuffers.set(data.index, "");
          }
          break;
        }

        case "content_block_delta": {
          const block = contentBlocks[data.index];
          if (data.delta.type === "text_delta" && block?.type === "text") {
            block.text = (block.text || "") + data.delta.text;
            sseEmit(sseController, {
              type: "text_delta",
              text: data.delta.text,
            });
          } else if (data.delta.type === "input_json_delta") {
            const prev = jsonBuffers.get(data.index) || "";
            jsonBuffers.set(data.index, prev + data.delta.partial_json);
          }
          break;
        }

        case "content_block_stop": {
          const jsonBuf = jsonBuffers.get(data.index);
          if (
            jsonBuf !== undefined &&
            contentBlocks[data.index]?.type === "tool_use"
          ) {
            try {
              contentBlocks[data.index].input = JSON.parse(jsonBuf);
            } catch {
              contentBlocks[data.index].input = {};
            }
            jsonBuffers.delete(data.index);
          }
          break;
        }

        case "message_delta":
          stopReason = data.delta?.stop_reason || stopReason;
          if (data.usage) {
            usage.output_tokens = data.usage.output_tokens;
          }
          break;
      }
    }
  }

  return { content: contentBlocks, stop_reason: stopReason, usage };
}

async function callClaudeStream(
  sseController: ReadableStreamDefaultController,
  paperMarkdown: string,
  messages: ClaudeMessage[],
  options?: { includePaper?: boolean; model?: string }
): Promise<{
  content: ClaudeContentBlock[];
  stop_reason: string;
  usage: ClaudeUsage;
}> {
  const apiKey = process.env.ANTHROPIC_API_KEY!;
  const includePaper = options?.includePaper !== false;
  const model = options?.model || CLAUDE_MODEL;

  const system = includePaper
    ? [
        {
          type: "text",
          text: SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
        {
          type: "text",
          text: `Here is the full text of the research paper:\n\n${paperMarkdown}`,
          cache_control: { type: "ephemeral" },
        },
      ]
    : [
        {
          type: "text",
          text: SYSTEM_PROMPT + "\n\n(The paper was provided in the earlier turn — refer to your prior analysis in the conversation.)",
        },
      ];

  const tools = [
    {
      name: "tavily_search",
      description:
        "Search the web for external information not found in the paper. Use this for citation verification, SOTA comparisons, code repositories, author info, or any facts not in the paper.",
      input_schema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "The search query",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "ingest_paper",
      description:
        "Search for a research paper by title and add it to the ingestion queue. Use this when the user mentions a paper they want to read or ingest.",
      input_schema: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "The paper title to search for",
          },
          year: {
            type: "number",
            description:
              "Optional publication year to narrow search",
          },
        },
        required: ["title"],
      },
    },
    {
      name: "search_library",
      description:
        "Search the user's paper library using keyword queries. Returns papers matching the query ranked by relevance. Use specific keywords, author names, or topic terms rather than full sentences. You can call this multiple times with different queries to broaden the search.",
      input_schema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Search keywords (e.g. 'transformer attention mechanism', 'Vaswani', 'reinforcement learning reward shaping'). Supports AND (space), OR, quoted phrases, and - for exclusion.",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "create_diagram",
      description:
        "Saves HTML body content to the server and returns a URL where the diagram is viewable. The server wraps your body_html in a full page with Mermaid.js, KaTeX CSS/JS, and responsive styles already loaded. You only provide the inner body content. The response includes a markdown_link you should share with the user. Supported content: Mermaid (<pre class=\"mermaid\">), inline SVG, HTML tables, styled text, KaTeX math ($ and $$). Do NOT include <html>/<head>/<body> tags.",
      input_schema: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "Short title for the diagram",
          },
          description: {
            type: "string",
            description: "Brief description of what this diagram explains",
          },
          body_html: {
            type: "string",
            description:
              "HTML body content only (no <html>/<head>/<body> tags). Use <pre class=\"mermaid\"> for Mermaid diagrams, inline SVG, HTML tables, etc.",
          },
        },
        required: ["title", "description", "body_html"],
      },
    },
  ];

  const payload = JSON.stringify({
    model,
    max_tokens: 4096,
    stream: true,
    system,
    tools,
    messages,
  });

  let lastStatus = 0;
  let lastBody = "";

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(CLAUDE_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: payload,
    });

    if (res.ok) {
      return await parseClaudeSSE(res, sseController);
    }

    lastStatus = res.status;
    lastBody = await res.text();

    // Retry on 429 (rate limit) and 529 (overloaded)
    if ((res.status === 429 || res.status === 529) && attempt < MAX_RETRIES) {
      // Use retry-after header if available, otherwise exponential backoff
      // Cap at 15s to avoid browser timeout — better to fail fast
      const retryAfterHeader = res.headers.get("retry-after");
      const rawBackoffMs = retryAfterHeader
        ? parseFloat(retryAfterHeader) * 1000
        : INITIAL_BACKOFF_MS * Math.pow(2, attempt);
      const backoffMs = Math.min(rawBackoffMs, 15_000);
      console.warn(
        `[Claude] ${res.status} on ${CLAUDE_MODEL} (attempt ${attempt + 1}/${MAX_RETRIES}), ` +
          `retrying in ${(backoffMs / 1000).toFixed(1)}s` +
          (rawBackoffMs > 15_000 ? ` (capped from ${(rawBackoffMs / 1000).toFixed(0)}s)` : "") +
          `...`
      );
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      continue;
    }
  }

  // All Sonnet retries failed with 429/529 — fall back to Haiku
  if (lastStatus === 429 || lastStatus === 529) {
    console.warn(
      `[Claude] ${CLAUDE_MODEL} exhausted ${MAX_RETRIES} retries (${lastStatus}), falling back to ${CLAUDE_FALLBACK_MODEL}`
    );
    const fallbackPayload = JSON.stringify({
      model: CLAUDE_FALLBACK_MODEL,
      max_tokens: 4096,
      stream: true,
      system,
      tools,
      messages,
    });

    const res = await fetch(CLAUDE_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: fallbackPayload,
    });

    if (res.ok) {
      return await parseClaudeSSE(res, sseController);
    }

    const text = await res.text();
    throw new Error(`Claude fallback API error (${res.status}): ${text}`);
  }

  throw new Error(`Claude API error (${lastStatus}): ${lastBody}`);
}

async function executeTavilySearch(
  query: string
): Promise<Record<string, unknown>> {
  console.log(`[Tavily] Searching: "${query}"`);
  const startTime = Date.now();
  try {
    const response = await tvly.search(query, {
      searchDepth: "basic",
      maxResults: 5,
      includeAnswer: true,
    });
    const elapsed = Date.now() - startTime;
    console.log(
      `[Tavily] Search completed in ${elapsed}ms — ` +
        `${response.results.length} results, ` +
        `answer=${response.answer ? "yes" : "no"}`
    );
    if (response.results.length > 0) {
      console.log(
        `[Tavily] Top results:\n` +
          response.results
            .map((r, i) => `  ${i + 1}. ${r.title} (${r.url})`)
            .join("\n")
      );
    }
    return {
      answer: response.answer,
      results: response.results.map((r) => ({
        title: r.title,
        url: r.url,
        content: r.content,
      })),
    };
  } catch (err) {
    const elapsed = Date.now() - startTime;
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Tavily] Search FAILED after ${elapsed}ms: ${errMsg}`);
    if (err instanceof Error && err.stack) {
      console.error(`[Tavily] Stack: ${err.stack}`);
    }
    return {
      error: `Search failed: ${errMsg}`,
      results: [],
    };
  }
}

function sseEmit(
  controller: ReadableStreamDefaultController,
  event: Record<string, unknown>
) {
  controller.enqueue(
    new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)
  );
}

export async function POST(req: NextRequest) {
  // Parse and validate the request body before opening the stream
  let body: {
    messages: ChatMessage[];
    documentId: string;
    chatId?: string;
    highlightText?: string;
    highlightAnchor?: string;
  };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const {
    messages,
    documentId,
    chatId: incomingChatId,
    highlightText,
    highlightAnchor,
  } = body;

  if (!documentId) {
    return NextResponse.json(
      { error: "documentId is required" },
      { status: 400 }
    );
  }

  const paperMarkdown = await getPaperMarkdown(documentId);
  if (!paperMarkdown) {
    return NextResponse.json(
      { error: "Paper not found. Please re-upload." },
      { status: 404 }
    );
  }

  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Determine or create chatId
        let chatId = incomingChatId;
        if (!chatId) {
          const lastUserMsg = [...messages]
            .reverse()
            .find((m) => m.role === "user");
          const title = lastUserMsg
            ? lastUserMsg.content.slice(0, 80)
            : "New Chat";
          chatId = await createChat(
            documentId,
            title,
            highlightText,
            highlightAnchor
          );
        }

        // Save the latest user message to DB
        const lastMsg = messages[messages.length - 1];
        if (lastMsg && lastMsg.role === "user") {
          await addChatMessage(chatId, "user", lastMsg.content);
        }

        // Build Claude messages from chat history
        const claudeMessages: ClaudeMessage[] = messages.map((m) => ({
          role: m.role,
          content: m.content,
        }));

        // Track cumulative usage across steps
        let totalUsage: ClaudeUsage = {
          input_tokens: 0,
          output_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        };

        function accumulateUsage(usage: ClaudeUsage) {
          totalUsage.input_tokens! += usage.input_tokens || 0;
          totalUsage.output_tokens! += usage.output_tokens || 0;
          totalUsage.cache_creation_input_tokens! +=
            usage.cache_creation_input_tokens || 0;
          totalUsage.cache_read_input_tokens! +=
            usage.cache_read_input_tokens || 0;
        }

        async function emitResultAndClose(text: string) {
          await addChatMessage(chatId!, "assistant", text);

          console.log(
            `[Cache] paper=${documentId} chat=${chatId} ` +
              `creation=${totalUsage.cache_creation_input_tokens} ` +
              `read=${totalUsage.cache_read_input_tokens} ` +
              `input=${totalUsage.input_tokens} ` +
              `output=${totalUsage.output_tokens}`
          );
          await logCacheUsage(
            documentId,
            chatId!,
            totalUsage.cache_creation_input_tokens!,
            totalUsage.cache_read_input_tokens!,
            totalUsage.input_tokens!,
            totalUsage.output_tokens!
          );

          sseEmit(controller, {
            type: "result",
            role: "assistant",
            content: text,
            chatId,
            usage: totalUsage,
          });
          controller.close();
        }

        // Agent loop: call Claude, execute tools if requested, repeat
        // Step 0: Sonnet with full paper (deep reasoning)
        // Step 1+: Haiku without paper (presenting tool results — fast & cheap)
        for (let step = 0; step < MAX_STEPS; step++) {
          const isFirstStep = step === 0;

          // Emit status before each Claude call
          if (isFirstStep) {
            sseEmit(controller, { type: "status", message: "Thinking..." });
          } else {
            sseEmit(controller, {
              type: "status",
              message: "Reading results...",
            });
          }

          const response = await callClaudeStream(
            controller,
            paperMarkdown,
            claudeMessages,
            {
              includePaper: isFirstStep,
              model: isFirstStep ? CLAUDE_MODEL : CLAUDE_FALLBACK_MODEL,
            }
          );
          accumulateUsage(response.usage);

          if (response.stop_reason !== "tool_use") {
            console.log(
              `[Agent] Step ${step + 1}/${MAX_STEPS} (${isFirstStep ? "sonnet" : "haiku"}): finished with stop_reason=${response.stop_reason}`
            );
            const text = response.content
              .filter((b) => b.type === "text")
              .map((b) => b.text)
              .join("");

            await emitResultAndClose(text);
            return;
          }

          // Tool use handling
          const toolUseBlocks = response.content.filter(
            (b) => b.type === "tool_use"
          );
          if (toolUseBlocks.length === 0) {
            console.log(
              `[Agent] Step ${step + 1}: stop_reason=tool_use but no tool_use blocks found`
            );
            break;
          }

          console.log(
            `[Agent] Step ${step + 1}/${MAX_STEPS} (${isFirstStep ? "sonnet" : "haiku"}): requested ${toolUseBlocks.length} tool(s): ` +
              toolUseBlocks
                .map((b) => `${b.name}(${JSON.stringify(b.input)})`)
                .join(", ")
          );

          claudeMessages.push({
            role: "assistant",
            content: response.content,
          });

          const toolResults = await Promise.all(
            toolUseBlocks.map(async (block) => {
              let result: string;
              if (block.name === "tavily_search") {
                sseEmit(controller, {
                  type: "status",
                  message: `Searching: "${block.input!.query}"`,
                });
                const searchResult = await executeTavilySearch(
                  block.input!.query
                );
                result = JSON.stringify(searchResult);
              } else if (block.name === "ingest_paper") {
                const input = block.input as unknown as {
                  title: string;
                  year?: number;
                };
                sseEmit(controller, {
                  type: "status",
                  message: `Ingesting paper: "${input.title}"`,
                });
                console.log(
                  `[Agent] Ingesting paper: "${input.title}"${input.year ? ` (${input.year})` : ""}`
                );
                const ingestResult = await searchAndIngestPaper(
                  input.title,
                  input.year
                );
                result = JSON.stringify(ingestResult);
              } else if (block.name === "create_diagram") {
                const input = block.input as unknown as {
                  title: string;
                  description: string;
                  body_html: string;
                };
                sseEmit(controller, {
                  type: "status",
                  message: "Creating diagram...",
                });
                console.log(
                  `[Agent] Creating diagram: "${input.title}"`
                );
                const diagramId = await saveDiagram(
                  documentId,
                  chatId!,
                  input.title,
                  input.description,
                  input.body_html
                );
                const url = `/api/diagrams/${diagramId}`;
                result = JSON.stringify({
                  success: true,
                  diagram_id: diagramId,
                  url,
                  markdown_link: `[View: ${input.title}](${url})`,
                  instruction: "Include the markdown_link in your response. Do NOT reproduce the HTML content.",
                });
              } else if (block.name === "search_library") {
                const query = block.input!.query;
                sseEmit(controller, {
                  type: "status",
                  message: `Searching library: "${query}"`,
                });
                console.log(`[Agent] Searching library: "${query}"`);
                const allPapers = await searchPapers(query);
                const matches = (allPapers as (typeof allPapers[number] & { rank?: number })[])
                  .filter(
                    (p) =>
                      (p.rank ?? 0) > 0 && p.id !== documentId
                  )
                  .slice(0, 10);
                result = JSON.stringify({
                  query,
                  total_matches: matches.length,
                  papers: matches.map((p) => ({
                    title: p.title,
                    authors: p.authors,
                    year: p.year,
                    venue: p.venue,
                    abstract: p.abstract,
                  })),
                });
              } else {
                console.warn(
                  `[Agent] Unknown tool requested: ${block.name}`
                );
                result = JSON.stringify({
                  error: `Unknown tool: ${block.name}`,
                });
              }
              console.log(
                `[Agent] Tool result for ${block.name} (${block.id}): ${result.slice(0, 200)}${result.length > 200 ? "..." : ""}`
              );
              return {
                type: "tool_result",
                tool_use_id: block.id!,
                content: result,
              };
            })
          );

          claudeMessages.push({
            role: "user",
            content: toolResults as unknown as ClaudeContentBlock[],
          });
        }

        // Exhausted MAX_STEPS — one final call with Haiku
        sseEmit(controller, {
          type: "status",
          message: "Reading results...",
        });
        const finalResponse = await callClaudeStream(
          controller,
          paperMarkdown,
          claudeMessages,
          {
            includePaper: false,
            model: CLAUDE_FALLBACK_MODEL,
          }
        );
        accumulateUsage(finalResponse.usage);

        const finalText = finalResponse.content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("");

        await emitResultAndClose(finalText);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Chat failed";
        console.error("Chat error:", message);
        if (err instanceof Error && err.stack) {
          console.error("Chat error stack:", err.stack);
        }
        sseEmit(controller, { type: "error", message });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
