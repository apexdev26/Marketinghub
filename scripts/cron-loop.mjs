// Scheduler for container / VM deployments without a platform cron: calls the app's job endpoint on a fixed cadence.
//   - every 5 minutes: socialPublish (scheduled posts go out on time) and slackAlerts (alerts reach Slack quickly)
//   - every hour (at minute 2): all jobs (reminders, syncs, monitors, scheduled reports, cleanup…)
// Env: APP_INTERNAL_URL (default http://localhost:3000), CRON_SECRET. Run ONE scheduler per deployment — the app also
// skips a job that is still running, so an accidental second scheduler can't double-run work.
//   node scripts/cron-loop.mjs           # run forever
//   node scripts/cron-loop.mjs --once    # one hourly round, then exit (smoke test)
const BASE = (process.env.APP_INTERNAL_URL ?? "http://localhost:3000").replace(/\/$/, "");
const SECRET = process.env.CRON_SECRET ?? "";
if (SECRET.length < 16) {
  console.error(JSON.stringify({ level: "error", msg: "CRON_SECRET must be set (16+ characters)" }));
  process.exit(1);
}

async function call(query) {
  const started = Date.now();
  try {
    const r = await fetch(`${BASE}/api/cron/run${query}`, { method: "POST", headers: { authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(55 * 60_000) });
    const body = await r.json().catch(() => ({}));
    const failed = Object.entries(body).filter(([, v]) => v && typeof v === "object" && "error" in v).map(([k]) => k);
    console.log(JSON.stringify({ time: new Date().toISOString(), level: r.ok && !failed.length ? "info" : "warn", msg: "cron run", query: query || "(all)", status: r.status, ms: Date.now() - started, failed }));
  } catch (e) {
    console.error(JSON.stringify({ time: new Date().toISOString(), level: "error", msg: "cron run failed", query, error: String(e?.message ?? e) }));
  }
}

// --once: one round, then let the process end on its own (exiting abruptly with open sockets crashes Node on Windows).
if (process.argv.includes("--once")) await call("");
else startLoop();

function startLoop() {
let lastHour = -1;
// Two independent lanes: the hourly round can take a while (audits, syncs, reports) and must never hold up the
// 5-minute publisher. (The app skips a job that is still running, so the overlap is safe.)
let hourlyBusy = false;
let publishBusy = false;
const lane = async (flag, set, query) => {
  if (flag()) return;
  set(true);
  try {
    await call(query);
  } finally {
    set(false);
  }
};
const tick = () => {
  const now = new Date();
  if (now.getUTCMinutes() % 5 === 0) lane(() => publishBusy, (v) => (publishBusy = v), "?job=socialPublish,slackAlerts");
  if (now.getUTCMinutes() >= 2 && now.getUTCHours() !== lastHour) {
    lastHour = now.getUTCHours();
    lane(() => hourlyBusy, (v) => (hourlyBusy = v), "");
  }
};
console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", msg: "scheduler started", target: BASE }));
setInterval(tick, 60_000);
tick();
}
