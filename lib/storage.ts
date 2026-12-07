import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomToken } from "./crypto";

/**
 * Storage driver interface. `local` writes to STORAGE_LOCAL_DIR (single server / shared volume);
 * `s3` uses @aws-sdk/client-s3 against AWS S3 or any S3-compatible endpoint (required with several app instances).
 */
export interface StorageDriver {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const localDir = path.resolve(process.env.STORAGE_LOCAL_DIR ?? "./uploads");

const local: StorageDriver = {
  async put(key, data) {
    const file = safePath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  },
  get: (key) => readFile(safePath(key)),
  async remove(key) {
    await unlink(safePath(key)).catch(() => undefined);
  },
};

function safePath(key: string) {
  const p = path.resolve(localDir, key);
  if (!p.startsWith(localDir + path.sep)) throw new Error("Invalid storage key");
  return p;
}

/**
 * S3 or any S3-compatible service (Cloudflare R2, MinIO, DigitalOcean Spaces, Backblaze B2, Wasabi…). Objects are
 * private: files are always served through the app's own authorised routes, never from public bucket URLs.
 * Env: S3_BUCKET, S3_REGION (default us-east-1), S3_ENDPOINT (non-AWS), S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY
 * (or the standard AWS credential chain, e.g. an instance/task role), S3_FORCE_PATH_STYLE=true (MinIO), S3_PREFIX.
 */
let s3Driver: StorageDriver | null = null;
function s3(): StorageDriver {
  if (s3Driver) return s3Driver;
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error("STORAGE_DRIVER=s3 needs S3_BUCKET");
  const prefix = (process.env.S3_PREFIX ?? "").replace(/^\/+|\/+$/g, "");
  const k = (key: string) => {
    if (key.includes("..") || key.startsWith("/")) throw new Error("Invalid storage key");
    return prefix ? `${prefix}/${key}` : key;
  };
  // Loaded lazily so local-storage installs never load the AWS SDK.
  const sdk = import("@aws-sdk/client-s3");
  const client = sdk.then(
    ({ S3Client }) =>
      new S3Client({
        region: process.env.S3_REGION ?? "us-east-1",
        endpoint: process.env.S3_ENDPOINT || undefined,
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
        credentials: process.env.S3_ACCESS_KEY_ID ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "" } : undefined,
        // Many S3-compatible services reject the newer default checksum headers; only send them when required.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      }),
  );
  s3Driver = {
    async put(key, data, contentType) {
      const [{ PutObjectCommand }, c] = await Promise.all([sdk, client]);
      await c.send(new PutObjectCommand({ Bucket: bucket, Key: k(key), Body: data, ContentType: contentType, ServerSideEncryption: process.env.S3_SSE === "none" ? undefined : process.env.S3_ENDPOINT ? undefined : "AES256" }));
    },
    async get(key) {
      const [{ GetObjectCommand }, c] = await Promise.all([sdk, client]);
      const r = await c.send(new GetObjectCommand({ Bucket: bucket, Key: k(key) }));
      return Buffer.from(await r.Body!.transformToByteArray());
    },
    async remove(key) {
      const [{ DeleteObjectCommand }, c] = await Promise.all([sdk, client]);
      await c.send(new DeleteObjectCommand({ Bucket: bucket, Key: k(key) })).catch(() => undefined);
    },
  };
  return s3Driver;
}

export function storage(): StorageDriver {
  const driver = process.env.STORAGE_DRIVER ?? "local";
  if (driver === "local") return local;
  if (driver === "s3") return s3();
  throw new Error(`Unknown STORAGE_DRIVER "${driver}" (use local or s3)`);
}

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const ALLOWED_MIME = [
  /^image\/(png|jpe?g|gif|webp)$/,
  /^application\/pdf$/,
  /^text\/(plain|csv)$/,
  /^application\/(msword|vnd\.openxmlformats-officedocument\..+|vnd\.ms-excel|vnd\.ms-powerpoint|zip)$/,
  /^video\/(mp4|webm|quicktime)$/,
];

export function newKey(prefix: string, fileName: string) {
  const ext = path.extname(fileName).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 10);
  return `${prefix}/${new Date().toISOString().slice(0, 7)}/${randomToken(16)}${ext}`;
}
