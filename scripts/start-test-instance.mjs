// TEST-ONLY: the built app on :3102 against the TEST database (TEST_DATABASE_URL in .env), with no mock providers —
// the target of `npm test` (platform, SEO and security suites), so tests never touch the demo data on :3100.
// The integration suites use :3101 (scripts/start-google-mock-instance.mjs), which adds the mock providers.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const dotenv = Object.fromEntries(readFileSync(".env", "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const testDb = process.env.TEST_DATABASE_URL ?? dotenv.TEST_DATABASE_URL;
if (!testDb) throw new Error("Set TEST_DATABASE_URL in .env and run `npm run db:test:setup` first");
const env = { ...process.env, DATABASE_URL: testDb, APP_URL: "http://localhost:3102", MAIL_CAPTURE_URL: "" };
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3102"], { env, stdio: "inherit" });
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
