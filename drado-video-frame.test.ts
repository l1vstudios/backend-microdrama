import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { lastVideoFrame, trimVideoToTwoSeconds } from './drado-video-frame';

test('H3 2-second delivery trims MP4 and extracts a usable continuity frame', async () => {
  if (!ffmpeg) throw new Error('FFmpeg binary unavailable');
  const folder = await mkdtemp(join(tmpdir(), 'drado-frame-test-'));
  try {
    const source = join(folder, 'source.mp4');
    const process = Bun.spawn([ffmpeg, '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x96:rate=24', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', source], { stdout: 'ignore', stderr: 'pipe' });
    const error = await new Response(process.stderr).text();
    expect(await process.exited).toBe(0);
    expect(error).toBe('');
    const video = await trimVideoToTwoSeconds(await readFile(source));
    expect(video.toString('ascii', 4, 8)).toBe('ftyp');
    const frame = await lastVideoFrame(video);
    expect(frame.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(video.length).toBeGreaterThan(1000);
  } finally { await rm(folder, { recursive: true, force: true }); }
}, 30_000);
