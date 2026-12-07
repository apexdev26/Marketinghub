// Outbound HTTP for crawling/verification of user-supplied URLs.
// SSRF guard:
//  • only http(s);
//  • every address is parsed strictly (IPv4, IPv6 incl. IPv4-mapped / compat / NAT64 forms) and must be public;
//    anything that doesn't parse is denied;
//  • DNS answers are validated inside the socket's own lookup, so the connection uses exactly the address that
//    was checked (no DNS-rebinding race between "check" and "connect");
//  • every redirect hop is re-validated; responses are size- and time-limited.
// Set ALLOW_PRIVATE_FETCH=true only for local testing of internal sites.
import { lookup as dnsLookup } from "node:dns";
import { isIP } from "node:net";
import { Agent, fetch as ufetch } from "undici";

export const USER_AGENT = `MarketingHubBot/1.0 (+${process.env.APP_URL ?? "http://localhost"}; SEO audit)`;

export class FetchBlockedError extends Error {}

const allowPrivate = () => process.env.ALLOW_PRIVATE_FETCH === "true";

function v4Private(parts: number[]) {
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function parseV4(s: string): number[] | null {
  const p = s.split(".");
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x))) return null;
  const n = p.map(Number);
  return n.every((x) => x <= 255) ? n : null;
}

/** Expand an IPv6 string to 8 16-bit groups (handles "::" and a trailing dotted IPv4). */
function parseV6(input: string): number[] | null {
  let s = input.toLowerCase().split("%")[0];
  const v4tail = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4tail) {
    const v4 = parseV4(v4tail[1]);
    if (!v4) return null;
    s = s.slice(0, -v4tail[1].length) + `${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (![...head, ...tail].every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  return [...head.map((g) => parseInt(g, 16)), ...Array(halves.length === 2 ? missing : 0).fill(0), ...tail.map((g) => parseInt(g, 16))];
}

/** true = must not be contacted. Unknown / unparseable input is treated as private (default deny). */
export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const v4 = parseV4(address);
    return !v4 || v4Private(v4);
  }
  if (kind !== 6) return true;
  const g = parseV6(address);
  if (!g) return true;
  const embedded = (hi: number, lo: number) => v4Private([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  const zeros = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 8)) return true; // ::
  if (zeros(0, 7) && g[7] === 1) return true; // ::1
  if (zeros(0, 5) && (g[5] === 0xffff || g[5] === 0)) return embedded(g[6], g[7]); // ::ffff:a.b.c.d and ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return embedded(g[6], g[7]); // NAT64 64:ff9b::/96
  if (g[0] === 0x2002) return embedded(g[1], g[2]); // 6to4 embeds an IPv4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x0100 && zeros(1, 4)) return true; // discard 100::/64
  return false;
}

/** DNS lookup that only ever hands public addresses to the socket. */
function guardedLookup(hostname: string, options: { all?: boolean; family?: number } | number, cb: (...a: unknown[]) => void) {
  const opts = typeof options === "number" ? { family: options } : options ?? {};
  dnsLookup(hostname, { all: true, verbatim: true, family: opts.family as 0 | 4 | 6 | undefined }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs as { address: string; family: number }[];
    if (!list.length) return cb(new FetchBlockedError(`No address for ${hostname}`));
    if (!allowPrivate() && list.some((a) => isPrivateAddress(a.address))) return cb(new FetchBlockedError("Address resolves to a private or reserved network"));
    if (opts.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
}

const agent = new Agent({ connect: { lookup: guardedLookup as never, timeout: 15_000 }, headersTimeout: 20_000, bodyTimeout: 20_000 });

function assertUrlAllowed(url: URL) {
  if (!["http:", "https:"].includes(url.protocol)) throw new FetchBlockedError(`Unsupported protocol ${url.protocol}`);
  if (allowPrivate()) return;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) throw new FetchBlockedError("Internal hosts are not allowed");
  // IP literals never go through DNS, so check them here.
  if (isIP(host) && isPrivateAddress(host)) throw new FetchBlockedError("Address is in a private or reserved network");
}

export type SafeResponse = {
  url: string; // final URL after redirects
  status: number;
  /** status of the first response (e.g. 301) — differs from `status` when redirected */
  firstStatus: number;
  headers: Headers;
  body: string;
  redirects: string[];
  ms: number;
  truncated: boolean;
};

export async function safeFetch(
  input: string,
  opts: { method?: "GET" | "HEAD"; timeoutMs?: number; maxBytes?: number; maxRedirects?: number; accept?: string } = {},
): Promise<SafeResponse> {
  const { method = "GET", timeoutMs = 15000, maxBytes = 3_000_000, maxRedirects = 5 } = opts;
  const started = Date.now();
  const redirects: string[] = [];
  let firstStatus = 0;
  let url = new URL(input);
  for (let hop = 0; ; hop++) {
    assertUrlAllowed(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await ufetch(url, {
        method,
        redirect: "manual",
        signal: ctrl.signal,
        dispatcher: agent,
        headers: { "User-Agent": USER_AGENT, Accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
      });
    } catch (e) {
      const cause = (e as { cause?: unknown }).cause;
      if (cause instanceof FetchBlockedError) throw cause;
      throw e;
    } finally {
      clearTimeout(timer);
    }
    if (!firstStatus) firstStatus = res.status;
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (hop >= maxRedirects) throw new Error("Too many redirects");
      const next = new URL(res.headers.get("location")!, url);
      redirects.push(next.toString());
      await res.body?.cancel();
      url = next;
      continue;
    }
    let body = "";
    let truncated = false;
    if (method === "GET" && res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      const deadline = Date.now() + timeoutMs * 2;
      for (;;) {
        const left = deadline - Date.now();
        let t: NodeJS.Timeout | undefined;
        const step = await Promise.race([reader.read(), new Promise<"timeout">((r) => (t = setTimeout(() => r("timeout"), Math.max(0, left))))]).finally(() => clearTimeout(t));
        if (step === "timeout") {
          await reader.cancel().catch(() => {});
          throw new Error("The page took too long to download");
        }
        const { done, value } = step;
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          truncated = true;
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
      body = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
    } else await res.body?.cancel().catch(() => {});
    return { url: url.toString(), status: res.status, firstStatus, headers: res.headers as unknown as Headers, body, redirects, ms: Date.now() - started, truncated };
  }
}
