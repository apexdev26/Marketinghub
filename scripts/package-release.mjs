// Builds release/marketinghub-<date>.zip: the source and deployment files needed to put MarketingHub live
// (Docker / any Node host). Never includes secrets or local data: .env, the local database (.pgdata), uploads, logs,
// backups, node_modules or build output. After writing the zip it checks that none of the values in .env appear in it.
//   node scripts/package-release.mjs
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXCLUDE_DIRS = new Set(["node_modules", ".next", ".next-dev", ".pgdata", "uploads", "logs", "backups", "release", ".claude", ".git", "coverage"]);
const EXCLUDE_FILE = (rel) => /^\.env(\..*)?$/.test(path.basename(rel)) && path.basename(rel) !== ".env.example" || /\.(log|tsbuildinfo)$/.test(rel) || rel === "next-env.d.ts";

const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (e.isDirectory()) {
      if (!EXCLUDE_DIRS.has(e.name)) walk(abs);
    } else if (!EXCLUDE_FILE(rel)) files.push(rel);
  }
})(root);

const stamp = new Date().toISOString().slice(0, 10);
const name = `marketinghub-${stamp}`;
const zip = new JSZip();
for (const rel of files) {
  const exec = rel.endsWith(".sh");
  zip.file(`${name}/${rel}`, readFileSync(path.join(root, rel)), { unixPermissions: exec ? 0o755 : 0o644, date: statSync(path.join(root, rel)).mtime });
}
const buf = await zip.generateAsync({ type: "nodebuffer", platform: "UNIX", compression: "DEFLATE", compressionOptions: { level: 9 } });
mkdirSync(path.join(root, "release"), { recursive: true });
const out = path.join(root, "release", `${name}.zip`);
writeFileSync(out, buf);

// Safety check: no secret value from the local .env may appear anywhere in the archive.
const envPath = path.join(root, ".env");
const secrets = existsSync(envPath)
  ? readFileSync(envPath, "utf8").split(/\r?\n/).map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean)
      .filter(([, k, v]) => v.length >= 8 && /KEY|SECRET|PASS|TOKEN|DATABASE_URL/.test(k))
      // The local development database URL (localhost) is the documented default in .env.example — not a secret.
      .filter(([, , v]) => !/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(v)).map(([, k, v]) => ({ k, v }))
  : [];
const check = await JSZip.loadAsync(buf);
const leaks = [];
for (const [p, f] of Object.entries(check.files)) {
  if (f.dir) continue;
  const text = (await f.async("nodebuffer")).toString("latin1");
  for (const s of secrets) if (text.includes(s.v)) leaks.push(`${p} contains the value of ${s.k}`);
}
if (leaks.length) {
  console.error("REFUSING: secrets found in the archive:\n" + leaks.join("\n"));
  process.exit(1);
}
console.log(JSON.stringify({ zip: out, files: files.length, mb: +(buf.length / 1048576).toFixed(2), secretsChecked: secrets.map((s) => s.k) }, null, 1));
