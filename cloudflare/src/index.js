import { handleApi } from "./api.js";
import { runSync } from "./sync.js";

const DAILY_CRON = "37 5 * * *";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return handleApi(request, env, ctx);
    // Everything else is the React app (single-page routing handled by the assets config).
    return env.ASSETS.fetch(request);
  },

  // DAILY_CRON lists the day's new decisions; the every-minute tick does background work and idles when done.
  // The run is awaited, not handed to ctx.waitUntil: background work is cut off ~30s after the handler returns,
  // while an awaited cron handler may run for the cron wall-time limit (15 minutes on Workers Paid).
  async scheduled(event, env) {
    const trigger = event.cron === DAILY_CRON ? "daily" : "tick";
    const r = await runSync(env, trigger);
    if (r && r.error) console.error("sync error", r.error);
  },
};
