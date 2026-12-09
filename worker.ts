// Not type-checked with the app (tsconfig excludes it): .open-next/ only exists after a build.
// Wraps the OpenNext worker to add a scheduled refresh of the official X posts.
import handler from "./.open-next/worker.js";
import { OFFICIAL_ACCOUNTS } from "./src/lib/sources";

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";

const SITE = "https://thoofaan.com";
const CRON_MINUTES = 5;

type Env = { WORKER_SELF_REFERENCE: { fetch(request: Request): Promise<Response> } };
type ScheduledEvent = { scheduledTime: number };
type Context = { waitUntil(promise: Promise<unknown>): void };

const worker = {
  fetch: handler.fetch,
  async scheduled(event: ScheduledEvent, env: Env, ctx: Context) {
    const slot = Math.floor(event.scheduledTime / (CRON_MINUTES * 60_000)) % OFFICIAL_ACCOUNTS.length;
    const { handle } = OFFICIAL_ACCOUNTS[slot];
    ctx.waitUntil(env.WORKER_SELF_REFERENCE.fetch(new Request(`${SITE}/api/posts?handle=${encodeURIComponent(handle)}`)));
  },
};

export default worker;
