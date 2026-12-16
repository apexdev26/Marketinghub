// TEST-ONLY: runs the built app on :3101 wired to the mock Google APIs (scripts/mock-google.mjs on :3199), the mock
// Meta APIs (scripts/mock-meta.mjs on :3198) and the mock DataForSEO + competitor site (scripts/mock-seo.mjs on :3197). Shares the dev database — tests create and delete their own temporary company.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

// The automated tests use their own database (TEST_DATABASE_URL in .env), never the demo data.
const dotenv = Object.fromEntries(readFileSync(".env", "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const testDb = process.env.TEST_DATABASE_URL ?? dotenv.TEST_DATABASE_URL;

const env = {
  ...process.env,
  ...(testDb ? { DATABASE_URL: testDb } : {}),
  POSTMARK_API_BASE_OVERRIDE: "http://localhost:3197/postmark",
  GOOGLE_API_BASE_OVERRIDE: "http://localhost:3199",
  GOOGLE_CLIENT_ID: "mock-client",
  GOOGLE_CLIENT_SECRET: "mock-secret",
  GOOGLE_ADS_DEVELOPER_TOKEN: "mock-dev-token",
  META_API_BASE_OVERRIDE: "http://localhost:3198",
  META_APP_ID: "mock-meta-app",
  META_APP_SECRET: "mock-meta-secret",
  // Competitor research (Phase 5): DataForSEO + fake competitor site (scripts/mock-seo.mjs on :3197), Meta Ad Library.
  DATAFORSEO_API_BASE_OVERRIDE: "http://localhost:3197",
  DATAFORSEO_LOGIN: "mock-dfs",
  DATAFORSEO_PASSWORD: "mock-dfs-pass",
  META_AD_LIBRARY_TOKEN: "adlib-token",
  // AI providers (Phase 6) → mock routes in scripts/mock-seo.mjs.
  AI_API_BASE_OVERRIDE: "http://localhost:3197/ai",
  ANTHROPIC_API_KEY: "mock-anthropic",
  OPENAI_API_KEY: "mock-openai",
  GEMINI_API_KEY: "mock-gemini",
  PERPLEXITY_API_KEY: "mock-pplx",
  // The fake competitor website is on localhost, which the SSRF guard blocks unless this is set. Test instance only.
  ALLOW_PRIVATE_FETCH: "true",
  // Uploads go to the mock S3 endpoint (scripts/mock-seo.mjs /s3/…) so the S3 driver is exercised by every upload test.
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: "http://localhost:3197/s3",
  S3_BUCKET: "marketinghub-test",
  S3_REGION: "us-east-1",
  S3_FORCE_PATH_STYLE: "true",
  S3_ACCESS_KEY_ID: "mock-s3-key",
  S3_SECRET_ACCESS_KEY: "mock-s3-secret",
  S3_PREFIX: "test",
  APP_URL: "http://localhost:3101",
  // Emails (Phase 7 reports) are captured by the mock instead of being sent.
  MAIL_CAPTURE_URL: "http://localhost:3197/__mail",
  // Slack webhooks, Ahrefs and Semrush → mock routes in scripts/mock-seo.mjs.
  SLACK_API_BASE_OVERRIDE: "http://localhost:3197/slack",
  AHREFS_API_BASE_OVERRIDE: "http://localhost:3197/ahrefs",
  SEMRUSH_API_BASE_OVERRIDE: "http://localhost:3197/semrush",
};
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3101"], { env, stdio: "inherit" });
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
