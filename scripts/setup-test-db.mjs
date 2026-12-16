// Creates (or refreshes) the separate TEST database used by the automated tests and the :3101 test instance, so tests
// never touch the demo data. Uses TEST_DATABASE_URL from .env (e.g. postgresql://postgres:postgres@localhost:5433/marketinghub_test).
//   node scripts/setup-test-db.mjs            # create if missing, migrate, seed the four-company fixture
//   node scripts/setup-test-db.mjs --fresh    # drop and recreate it first (TEST database only)
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const env = Object.fromEntries(readFileSync(".env", "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const url = process.env.TEST_DATABASE_URL ?? env.TEST_DATABASE_URL;
if (!url) throw new Error("Set TEST_DATABASE_URL in .env (see .env.example)");
const u = new URL(url);
const dbName = u.pathname.replace(/^\//, "");
if (!/test/i.test(dbName)) throw new Error(`Refusing: "${dbName}" doesn't look like a test database (its name must contain "test")`);
if (url === (process.env.DATABASE_URL ?? env.DATABASE_URL)) throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL");
const admin = new URL(url);
admin.pathname = "/postgres";
const db = new PrismaClient({ datasourceUrl: admin.toString() });
const exists = (await db.$queryRawUnsafe(`SELECT 1 FROM pg_database WHERE datname = '${dbName.replace(/'/g, "")}'`)).length > 0;
if (exists && process.argv.includes("--fresh")) {
  await db.$executeRawUnsafe(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`);
  await db.$executeRawUnsafe(`DROP DATABASE "${dbName}"`);
  console.log(`Dropped ${dbName}`);
}
if (!exists || process.argv.includes("--fresh")) {
  await db.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  console.log(`Created ${dbName}`);
}
await db.$disconnect();
const run = (cmd, extra = {}) => execSync(cmd, { stdio: "inherit", env: { ...process.env, DATABASE_URL: url, ...extra } });
run("npx prisma migrate deploy");
run("npx tsx prisma/seed.ts", { SEED_FULL: "1" });
run("npx tsx prisma/seed-seo.ts", { SEED_FULL: "1" });
console.log(`Test database ready: ${dbName}`);
