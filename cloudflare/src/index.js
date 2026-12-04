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
  async scheduled(event, env, ctx) {
    const trigger = event.cron === DAILY_CRON ? "daily" : "tick";
    ctx.waitUntil(runSync(env, trigger).then((r) => {
      if (r && r.error) console.error("sync error", r.error);
    }));
  },
};
