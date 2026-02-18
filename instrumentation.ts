export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { processQueue } = await import("@/lib/ingest");

    // Process any pending/stuck items on startup
    processQueue().catch(console.error);

    // Poll for new queue items every 10 seconds
    setInterval(() => {
      processQueue().catch(console.error);
    }, 10_000);

    console.log("[Instrumentation] Queue processor interval started (10s)");
  }
}
