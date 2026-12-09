import ffmpeg from 'ffmpeg-static';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function runFfmpeg(args: string[]): Promise<void> {
  if (!ffmpeg) throw new Error('FFmpeg tidak tersedia untuk memproses frame video.');
  const process = Bun.spawn([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', ...args], { stdout: 'ignore', stderr: 'pipe' });
  const [error, code] = await Promise.all([new Response(process.stderr).text(), process.exited]);
  if (code !== 0) throw new Error(`Pemrosesan video gagal: ${error.slice(0, 300)}`);
}

export async function trimVideoToTwoSeconds(data: Buffer): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'drado-h3-trim-'));
  try {
    const source = join(folder, 'source.mp4');
    const output = join(folder, 'trimmed.mp4');
    await Bun.write(source, data);
    await runFfmpeg(['-i', source, '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]);
    return readFile(output);
  } finally { await rm(folder, { recursive: true, force: true }); }
}

export async function lastVideoFrame(data: Buffer): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'drado-h3-endframe-'));
  try {
    const source = join(folder, 'source.mp4');
    const output = join(folder, 'last.jpg');
    await Bun.write(source, data);
    await runFfmpeg(['-sseof', '-0.1', '-i', source, '-frames:v', '1', '-q:v', '3', output]);
    return readFile(output);
  } finally { await rm(folder, { recursive: true, force: true }); }
}
