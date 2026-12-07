// Starts a self-contained PostgreSQL server for local development
// (no system install / Docker required). Data lives in ./.pgdata.
// Usage: npm run db:local   (keep it running in its own terminal)
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import path from "node:path";

const port = Number(process.env.LOCAL_PG_PORT ?? 5433);
const databaseDir = path.resolve(".pgdata");
const pg = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: "postgres",
  port,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

const fresh = !existsSync(path.join(databaseDir, "PG_VERSION"));
if (fresh) await pg.initialise();
await pg.start();
if (fresh) {
  try {
    await pg.createDatabase("marketinghub");
  } catch (e) {
    console.warn("createDatabase:", e.message);
  }
}
console.log(`PostgreSQL ready on postgresql://postgres:postgres@localhost:${port}/marketinghub`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
