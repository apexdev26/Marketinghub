import type { NextConfig } from "next";

// Content-Security-Policy. Next.js injects inline bootstrap scripts, so script-src needs 'unsafe-inline' (a nonce
// would make every page dynamic); the policy still blocks scripts from other origins, plugins, framing, foreign form
// targets and fetch/XHR to other hosts. Images may come from https (company logos, avatars, competitor ad previews).
const dev = process.env.NODE_ENV !== "production";
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob:",
  `connect-src 'self'${dev ? " ws: wss:" : ""}`,
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  // `next dev` builds into its own folder, so running the dev server can never overwrite the production build that
  // `next start` (http://localhost:3100, scripts/keep-running.ps1) is serving.
  distDir: dev ? ".next-dev" : ".next",
  poweredByHeader: false,
  experimental: {
    // Middleware copies request bodies and silently truncates them past this size (default 10 MB), which broke
    // uploads above 10 MB. Keep in sync with MAX_REQUEST_BYTES in middleware.ts (larger requests get a 413 there).
    middlewareClientMaxBodySize: "106mb",
  },
  // pdfkit reads its built-in font metrics from disk at runtime, so it must not be bundled.
  serverExternalPackages: ["@prisma/client", "bcryptjs", "nodemailer", "exceljs", "undici", "pdfkit", "@aws-sdk/client-s3", "qrcode"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: CSP },
          // Browsers ignore HSTS on plain http, so it is safe to send always; it takes effect once served over https.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
