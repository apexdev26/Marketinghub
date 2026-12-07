import { runAll } from "../lib/jobs";
import { db } from "../lib/db";

async function main() {
  const r = await runAll();
  console.log(JSON.stringify(r, null, 2));
  // Audits run in-process: wait (max 30 min) for any started by this run before exiting.
  const deadline = Date.now() + 30 * 60_000;
  while (Date.now() < deadline && (await db.seoAudit.count({ where: { status: { in: ["QUEUED", "RUNNING"] } } })) > 0) {
    await new Promise((res) => setTimeout(res, 5000));
  }
}

main().finally(() => db.$disconnect());
