import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { H3Reference } from './drado-minimax-h3';

export type H3PreparedReference = H3Reference & { role?: 'face' | 'body' };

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

/** Send the face and full-body views as clean references when a five-view character sheet is detected. */
export async function withMinimaxH3References<T>(references: H3Reference[], run: (prepared: H3PreparedReference[]) => Promise<T>): Promise<T> {
  if (references.length > 9) throw new Error('MiniMax H3 menerima maksimal 9 gambar referensi.');
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-refs-'));
  try {
    const prepared: H3PreparedReference[] = [];
    for (const [index, reference] of references.entries()) {
      const borders = reference.id.startsWith('CHAR_') ? await fiveViewBorders(reference.path).catch(() => undefined) : undefined;
      if (!borders || prepared.length + 2 + references.length - index - 1 > 9) {
        prepared.push(reference);
        continue;
      }
      const { width = 0, height = 0 } = await sharp(reference.path).metadata();
      const top = Math.floor(height * 0.085);
      const bottom = Math.floor(height * 0.955);
      const views = [
        { left: 4, right: borders[0] - 4, role: 'face' as const },
        { left: borders[1] + 4, right: borders[2] - 4, role: 'body' as const },
      ];
      for (const view of views) {
        if (view.right <= view.left || view.right > width) throw new Error('Panel master karakter tidak valid.');
        const path = join(work, `${prepared.length}-${reference.id}.jpg`);
        await sharp(reference.path).extract({ left: view.left, top, width: view.right - view.left, height: bottom - top }).jpeg({ quality: 92 }).toFile(path);
        prepared.push({ id: reference.id, path, role: view.role });
      }
    }
    return await run(prepared);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
