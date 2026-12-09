import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { H3Reference } from './drado-minimax-h3';

export type H3PreparedReference = H3Reference & { role?: 'face' | 'body' };

/** H3 rejects images narrower than a 0.4 aspect ratio; keep some margin. */
function fitH3FaceAspect(crop: { left: number; top: number; width: number; height: number }) {
  const maxHeight = Math.floor(crop.width / 0.45);
  if (crop.height <= maxHeight) return crop;
  return { ...crop, top: crop.top + Math.floor((crop.height - maxHeight) / 2), height: maxHeight };
}

async function fiveViewBorders(path: string): Promise<number[] | undefined> {
  const metadata = await sharp(path).metadata();
  if (!metadata.width || !metadata.height || metadata.width < 1000 || metadata.width / metadata.height < 1.5 || metadata.width / metadata.height > 2.2) return;
  const { data, info } = await sharp(path).resize({ width: 300 }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const borders: number[] = [];
  for (const target of [60, 120, 180, 240]) {
    let best = { x: -1, score: 0 };
    for (let x = target - 11; x <= target + 11; x++) {
      let dark = 0;
      let total = 0;
      for (let y = Math.floor(info.height * 0.12); y < Math.floor(info.height * 0.88); y++) {
        if (data[y * info.width + x] < 110) dark++;
        total++;
      }
      const score = dark / total;
      if (score > best.score) best = { x, score };
    }
    if (best.score < 0.9) return;
    borders.push(Math.round(best.x * metadata.width / info.width));
  }
  return borders.every((border, index) => index === 0 || border > borders[index - 1] + metadata.width * 0.15) ? borders : undefined;
}

/** Locate the first portrait panel in a five-column master with an optional blank header. */
async function portraitFacePanel(path: string): Promise<{ left: number; top: number; width: number; height: number } | undefined> {
  const { width = 0, height = 0 } = await sharp(path).metadata();
  if (width < 900 || height < width * 1.4 || height > width * 2.2) return;
  const { data, info } = await sharp(path).resize({ width: 300 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const seam = (x: number, start: number, end: number) => {
    let total = 0;
    for (let y = start; y < end; y++) {
      let strongest = 0;
      for (let xx = x - 2; xx <= x + 1; xx++) {
        const offset = (y * info.width + xx) * info.channels;
        let difference = 0;
        for (let channel = 0; channel < 3; channel++) difference += Math.abs(data[offset + channel] - data[offset + info.channels + channel]);
        strongest = Math.max(strongest, difference / 3);
      }
      total += strongest;
    }
    return total / Math.max(1, end - start);
  };
  const bands = Array.from({ length: 10 }, (_, index) => {
    const start = Math.floor(info.height * index * 0.08);
    const end = Math.min(info.height, Math.floor(info.height * (index + 1) * 0.08));
    return [60, 120, 180, 240].map(x => seam(x, start, end));
  });
  const first = bands.findIndex(scores => scores[0] > 28 && scores.filter(score => score > 28).length >= 2);
  if (first < 0) return;
  let last = first;
  for (let index = first + 1; index < bands.length; index++) {
    if (bands[index].filter(score => score > 19).length < 2) break;
    last = index;
  }
  const top = first <= 1 ? 0 : Math.floor(height * (first * 0.08 - 0.04));
  const bottom = Math.min(height, Math.floor(height * Math.min((last + 1) * 0.08 - 0.04, first * 0.08 + 0.35)));
  const crop = { left: 0, top, width: Math.floor(width * 0.198), height: bottom - top };
  if (crop.width < 160 || crop.height < 250) return;
  const { data: sample, info: sampleInfo } = await sharp(path).extract(crop).resize({ width: 100 }).raw().toBuffer({ resolveWithObject: true });
  let skin = 0;
  for (let index = 0; index < sample.length; index += sampleInfo.channels) {
    const [r, g, b] = [sample[index], sample[index + 1], sample[index + 2]];
    if (r > 70 && g > 40 && b > 25 && r > g * 1.08 && g > b * 1.04 && r - b > 20) skin++;
  }
  return skin / (sampleInfo.width * sampleInfo.height) >= 0.07 ? crop : undefined;
}

/** Send the face and full-body views as clean references when a five-view character sheet is detected. */
export async function withMinimaxH3References<T>(references: H3Reference[], run: (prepared: H3PreparedReference[]) => Promise<T>, options: { faceOnly?: boolean } = {}): Promise<T> {
  if (references.length > 9) throw new Error('MiniMax H3 menerima maksimal 9 gambar referensi.');
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-refs-'));
  try {
    const prepared: H3PreparedReference[] = [];
    for (const [index, reference] of references.entries()) {
      const borders = reference.id.startsWith('CHAR_') ? await fiveViewBorders(reference.path).catch(() => undefined) : undefined;
      const portrait = options.faceOnly && reference.id.startsWith('CHAR_') && !borders ? await portraitFacePanel(reference.path).catch(() => undefined) : undefined;
      if (portrait) {
        const path = join(work, `${prepared.length}-${reference.id}.jpg`);
        await sharp(reference.path).extract(fitH3FaceAspect(portrait)).jpeg({ quality: 94 }).toFile(path);
        prepared.push({ id: reference.id, path, role: 'face' });
        continue;
      }
      if (!borders || prepared.length + (options.faceOnly ? 1 : 2) + references.length - index - 1 > 9) {
        prepared.push(reference);
        continue;
      }
      const { width = 0, height = 0 } = await sharp(reference.path).metadata();
      const top = Math.floor(height * 0.085);
      const bottom = Math.floor(height * 0.955);
      const views = [
        { left: 4, right: borders[0] - 4, role: 'face' as const },
        { left: borders[1] + 4, right: borders[2] - 4, role: 'body' as const },
      ].slice(0, options.faceOnly ? 1 : 2);
      for (const view of views) {
        if (view.right <= view.left || view.right > width) throw new Error('Panel master karakter tidak valid.');
        const path = join(work, `${prepared.length}-${reference.id}.jpg`);
        await sharp(reference.path).extract(fitH3FaceAspect({ left: view.left, top, width: view.right - view.left, height: bottom - top })).jpeg({ quality: 92 }).toFile(path);
        prepared.push({ id: reference.id, path, role: view.role });
      }
    }
    for (const reference of prepared) {
      const { width, height } = await sharp(reference.path).metadata();
      if (!width || !height || width / height < 0.4 || width / height > 2.5) {
        throw new Error(`Rasio gambar ${reference.id} tidak diterima MiniMax (harus 0,4–2,5). Upload gambar dengan proporsi yang sesuai.`);
      }
    }
    return await run(prepared);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
