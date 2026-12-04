import { handleApi } from "./api.js";
import { runSync } from "./sync.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return handleApi(request, env, ctx);
    // Everything else is the React app (single-page routing handled by the assets config).
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runSync(env, "cron").then((r) => {
      if (r && r.error) console.error("sync error", r.error);
    }));
  },
};
