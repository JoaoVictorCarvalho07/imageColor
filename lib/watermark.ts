import "server-only";
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp, { type OverlayOptions } from "sharp";

export interface WatermarkOptions {
  text?: string;
  opacity?: number;
}

export interface ProcessedImage {
  preview: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

export function escapeXml(s: string): string {
  return s.replace(
    /[<>&'"]/g,
    (c) =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[
        c
      ] as string,
  );
}

const FONT_RELATIVE_PATH = join("assets", "fonts", "LiberationSans-Regular.ttf");

function fontPath(): string {
  const candidates = [
    process.env.WATERMARK_FONT_PATH,
    join(process.cwd(), FONT_RELATIVE_PATH),
  ].filter((p): p is string => Boolean(p));
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error(
      `Fonte da marca d'água não encontrada (${candidates.join(", ")}).`,
    );
  }
  return found;
}

async function renderText(
  text: string,
  fontSize: number,
  color: string,
): Promise<Buffer> {
  const markup = `<span foreground="${color}" letter_spacing="4000">${escapeXml(text)}</span>`;
  return sharp({
    text: {
      text: markup,
      font: `Liberation Sans ${fontSize}`,
      fontfile: fontPath(),
      dpi: 72,
      rgba: true,
    },
  })
    .png()
    .toBuffer();
}

async function label(
  text: string,
  fontSize: number,
  outline: number,
): Promise<Buffer> {
  const white = await renderText(text, fontSize, "#ffffff");
  const black = await renderText(text, fontSize, "#000000");
  const { width = 0, height = 0 } = await sharp(white).metadata();
  const pad = outline + 1;
  const ring: OverlayOptions[] = [];
  for (let dy = -outline; dy <= outline; dy++) {
    for (let dx = -outline; dx <= outline; dx++) {
      if ((dx === 0 && dy === 0) || dx * dx + dy * dy > outline * outline + outline) {
        continue;
      }
      ring.push({ input: black, left: pad + dx, top: pad + dy });
    }
  }
  return sharp({
    create: {
      width: width + pad * 2,
      height: height + pad * 2,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([...ring, { input: white, left: pad, top: pad }])
    .png()
    .toBuffer();
}

async function multiplyAlpha(png: Buffer, factor: number): Promise<Buffer> {
  const { data, info } = await sharp(png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) {
    data[i] = Math.round(data[i] * factor);
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

export interface PatternOptions {
  fontSize: number;
  stepX: number;
  stepY: number;
  outline: number;
  opacity: number;
}

export async function watermarkPattern(
  width: number,
  height: number,
  text: string,
  opts: PatternOptions,
): Promise<Buffer> {
  const stamp = await sharp(await label(text, opts.fontSize, opts.outline))
    .rotate(-30, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const overlays: OverlayOptions[] = [];
  for (let row = -1, y = -opts.stepY; y < height; row++, y += opts.stepY) {
    const offset = ((row % 2) + 2) % 2 === 1 ? Math.round(opts.stepX / 2) : 0;
    for (let x = -opts.stepX + offset; x < width; x += opts.stepX) {
      overlays.push({ input: stamp, left: Math.round(x), top: Math.round(y) });
    }
  }

  const canvas = await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(overlays)
    .png()
    .toBuffer();

  return multiplyAlpha(canvas, opts.opacity);
}

export const PHOTO_PATTERN = {
  fontSize: 24,
  stepX: 330,
  stepY: 180,
  outline: 1,
} as const;

export const VIDEO_PATTERN = {
  fontSize: 34,
  stepX: 440,
  stepY: 240,
  outline: 2,
} as const;

async function variant(
  input: Buffer,
  maxPx: number,
  text: string,
  opacity: number,
  quality: number,
): Promise<{ buf: Buffer; width: number; height: number }> {
  const resized = await sharp(input)
    .rotate()
    .resize({ width: maxPx, height: maxPx, fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const { width, height } = resized.info;
  const pattern = await watermarkPattern(width, height, text, {
    ...PHOTO_PATTERN,
    opacity,
  });
  const buf = await sharp(resized.data)
    .composite([{ input: pattern, top: 0, left: 0 }])
    .webp({ quality })
    .toBuffer();
  return { buf, width: width ?? maxPx, height: height ?? maxPx };
}

export async function processImage(
  input: Buffer,
  opts: WatermarkOptions = {},
): Promise<ProcessedImage> {
  const text = (opts.text || "ISABEL PONTES").toUpperCase();
  const opacity = opts.opacity ?? 0.4;
  const preview = await variant(input, 1600, text, opacity, 72);
  const thumb = await variant(input, 400, text, opacity, 70);
  return {
    preview: preview.buf,
    thumb: thumb.buf,
    width: preview.width,
    height: preview.height,
  };
}
