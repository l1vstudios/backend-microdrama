import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { withMinimaxH3References } from './drado-minimax-reference';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach(path => rmSync(path, { recursive: true, force: true })));

test('five-view character sheet sends separate clean face and body crops without changing the uploaded file', async () => {
  const work = mkdtempSync(join(tmpdir(), 'h3-sheet-test-'));
  directories.push(work);
  const sheet = join(work, 'character.jpg');
  const line = Buffer.alloc(8 * 800 * 3);
  await sharp({ create: { width: 1500, height: 800, channels: 3, background: '#bcbcbc' } })
    .composite([300, 600, 900, 1200].map(left => ({ input: line, raw: { width: 8, height: 800, channels: 3 }, left, top: 0 })))
    .jpeg().toFile(sheet);
  const original = await Bun.file(sheet).arrayBuffer();
  let croppedPaths: string[] = [];
  await withMinimaxH3References([{ id: 'CHAR_TEST_01', path: sheet }], async prepared => {
    expect(prepared.map(item => item.role)).toEqual(['face', 'body']);
    croppedPaths = prepared.map(item => item.path);
    for (const item of prepared) {
      const info = await sharp(item.path).metadata();
      expect(info.width).toBeGreaterThan(250);
      expect(info.width).toBeLessThan(310);
      expect(info.height).toBeLessThan(800);
    }
  });
  expect(croppedPaths.every(path => !existsSync(path))).toBe(true);
  expect(await Bun.file(sheet).arrayBuffer()).toEqual(original);
});
