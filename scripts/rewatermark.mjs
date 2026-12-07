// Reaplica a marca d'água nas cópias públicas (preview e thumb) já existentes.
// Uso (dry-run por padrão; só grava com --apply):
//   node --conditions=react-server scripts/rewatermark.mjs [--gallery <id>] [--limit <n>] [--apply]
// Variáveis: POCKETBASE_URL, POCKETBASE_ADMIN_EMAIL, POCKETBASE_ADMIN_PASSWORD,
//            CLOUDFLARE_R2_ACCOUNT_ID, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import PocketBase from "pocketbase";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
} from "@aws-sdk/client-s3";
import { fileURLToPath } from "node:url";
import { watermarkPattern, PHOTO_PATTERN } from "../lib/watermark.ts";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));

const BUCKET_PUBLIC = "image-color";
const BUCKET_BACKUP = "image-color-private";
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const galleryId = argValue("--gallery");
const limit = Number(argValue("--limit") ?? 0);
const text = (process.env.WATERMARK_TEXT || process.env.NEXT_PUBLIC_STUDIO_NAME || "ISABEL PONTES").toUpperCase();
const backupPrefix = `backup-rewatermark/${new Date().toISOString().replace(/[:.]/g, "-")}`;
const sampleDir = resolve(process.env.INIT_CWD ?? process.cwd(), argValue("--samples") ?? "rewatermark-samples");

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Variável de ambiente ${name} ausente.`);
  return v;
}

const r2 = new S3Client({
  region: "auto",
  endpoint:
    process.env.S3_ENDPOINT ??
    `https://${env("CLOUDFLARE_R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
  forcePathStyle: Boolean(process.env.S3_ENDPOINT),
  credentials: {
    accessKeyId: env("CLOUDFLARE_R2_ACCESS_KEY_ID"),
    secretAccessKey: env("CLOUDFLARE_R2_SECRET_ACCESS_KEY"),
  },
});

async function getObject(key) {
  const res = await r2.send(new GetObjectCommand({ Bucket: BUCKET_PUBLIC, Key: key }));
  return Buffer.from(await res.Body.transformToByteArray());
}

async function putObject(key, body) {
  await r2.send(
    new PutObjectCommand({ Bucket: BUCKET_PUBLIC, Key: key, Body: body, ContentType: "image/webp" }),
  );
}

async function backupObject(key) {
  await r2.send(
    new CopyObjectCommand({
      Bucket: BUCKET_BACKUP,
      CopySource: `${BUCKET_PUBLIC}/${key}`,
      Key: `${backupPrefix}/${key}`,
    }),
  );
}

async function rewatermark(buf) {
  const { width, height } = await sharp(buf).metadata();
  const pattern = await watermarkPattern(width, height, text, {
    ...PHOTO_PATTERN,
    opacity: 0.4,
  });
  return sharp(buf)
    .composite([{ input: pattern, top: 0, left: 0 }])
    .webp({ quality: 72 })
    .toBuffer();
}

const pb = new PocketBase(env("POCKETBASE_URL"));
pb.autoCancellation(false);
await pb
  .collection("_superusers")
  .authWithPassword(env("POCKETBASE_ADMIN_EMAIL"), env("POCKETBASE_ADMIN_PASSWORD"));

const items = await pb.collection("media_items").getFullList({
  filter: galleryId
    ? pb.filter("type = 'photo' && gallery = {:g}", { g: galleryId })
    : "type = 'photo'",
  fields: "id,gallery,preview_key,thumb_key",
  sort: "gallery,position",
});
const targets = limit > 0 ? items.slice(0, limit) : items;

console.log(
  `${apply ? "APLICANDO" : "DRY-RUN"}: ${targets.length} foto(s), texto "${text}"` +
    (apply ? `, backup em ${BUCKET_BACKUP}/${backupPrefix}/` : ""),
);
await mkdir(sampleDir, { recursive: true });

let ok = 0;
let failed = 0;
let samples = 0;
for (const item of targets) {
  try {
    for (const key of [item.preview_key, item.thumb_key].filter(Boolean)) {
      const original = await getObject(key);
      const updated = await rewatermark(original);
      if (samples < 3 && key === item.preview_key) {
        await writeFile(join(sampleDir, `${item.id}-antes.webp`), original);
        await writeFile(join(sampleDir, `${item.id}-depois.webp`), updated);
        samples++;
      }
      if (apply) {
        await backupObject(key);
        await putObject(key, updated);
      }
    }
    ok++;
  } catch (err) {
    failed++;
    console.error(`falha em ${item.id}:`, err instanceof Error ? err.message : err);
  }
}
console.log(`concluído: ${ok} ok, ${failed} falha(s). Amostras em ./${sampleDir}/`);
