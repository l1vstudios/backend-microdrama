import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type MinimaxH3Config = { url: string; username: string; password: string; caCert: string; curlBinary?: string };
export const MINIMAX_H3_MODEL = 'FastVideo/FastH3-Omni-FP8';
export type H3Reference = { id: string; path: string };
export type H3JobState = { id: string; status: 'queued' | 'in_progress' | 'completed'; progress: number };
type VideoResponse = { id?: unknown; status?: unknown; progress?: unknown; file_name?: unknown; error?: { message?: string } | string };
export type H3VideoFile = { id: string; fileName: string };

export function minimaxH3VideosUrl(value: string): string {
  const url = new URL(value);
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/sync$/, '');
  if (!url.pathname.endsWith('/v1/videos')) throw new Error('MINIMAX_H3_URL harus berakhir dengan /v1/videos.');
  return url.toString();
}

export async function minimaxH3Available(config?: MinimaxH3Config) {
  if (!config?.url || !config.username || !config.password || !config.caCert || !(config.curlBinary || Bun.which('curl'))) return false;
  try { minimaxH3VideosUrl(config.url); } catch { return false; }
  return Bun.file(config.caCert).exists() && (!config.curlBinary || Bun.file(config.curlBinary).exists());
}

function curlConfigValue(value: string) {
  if (/[\r\n\0]/.test(value)) throw new Error('Konfigurasi MiniMax H3 mengandung karakter tidak valid.');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function curlToFile(config: MinimaxH3Config, url: string, output: string, args: string[], signal?: AbortSignal): Promise<void> {
  const proc = Bun.spawn([config.curlBinary || 'curl', '--silent', '--show-error', '--fail-with-body', '--max-time', '7200', '--config', '-', ...args, '-o', output, '-w', '%{http_code}', url], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', signal });
  proc.stdin.write(`user = ${curlConfigValue(`${config.username}:${config.password}`)}\ncacert = ${curlConfigValue(config.caCert)}\n`);
  proc.stdin.end();
  const [status, error, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (signal?.aborted) throw new Error('Pemantauan MiniMax H3 dihentikan.');
  if (exitCode !== 0 || !/^2\d\d$/.test(status.trim())) {
    const body = /^4\d\d$|^5\d\d$/.test(status.trim()) ? await Bun.file(output).text().catch(() => '') : '';
    let reason = '';
    try {
      const failure = JSON.parse(body) as { error?: string | { message?: string }; detail?: string };
      reason = typeof failure.error === 'string' ? failure.error : failure.error?.message || failure.detail || '';
    } catch { /* Some proxies return plain text. */ }
    throw new Error(`MiniMax H3 gagal (HTTP ${status.trim() || 'unknown'}): ${(reason || body || error).trim().slice(0, 600)}`);
  }
}

async function readResponse(path: string): Promise<VideoResponse> {
  try { return JSON.parse(await Bun.file(path).text()) as VideoResponse; }
  catch { throw new Error('MiniMax H3 tidak mengembalikan metadata job JSON yang valid.'); }
}

async function downloadInRanges(config: MinimaxH3Config, url: string, work: string, signal?: AbortSignal): Promise<Buffer | undefined> {
  const probe = join(work, 'range-probe');
  const headers = join(work, 'range-headers');
  try {
    await curlToFile(config, url, probe, ['--range', '0-0', '--dump-header', headers], signal);
    const responseHeaders = await Bun.file(headers).text().catch(() => '');
    const match = /(?:^|\n)content-range:\s*bytes\s+0-0\/(\d+)/i.exec(responseHeaders);
    if (!match) {
      const data = await readFile(probe);
      return data.length >= 12 && data.toString('ascii', 4, 8) === 'ftyp' ? data : undefined;
    }
    const total = Number(match[1]);
    if (!Number.isSafeInteger(total) || total < 12) return undefined;
    const count = Math.min(8, Math.max(1, Math.ceil(total / (2 * 1024 * 1024))));
    const segments = Array.from({ length: count }, (_, index) => ({
      start: Math.floor(index * total / count),
      end: Math.floor((index + 1) * total / count) - 1,
      path: join(work, `range-${index}`),
    }));
    const results = await Promise.allSettled(segments.map(async segment => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await curlToFile(config, url, segment.path, ['--range', `${segment.start}-${segment.end}`, '--max-time', '900'], signal);
          const bytes = await readFile(segment.path);
          if (bytes.length !== segment.end - segment.start + 1) throw new Error('Ukuran bagian video tidak sesuai.');
          return bytes;
        } catch (error) {
          if (signal?.aborted || attempt === 1) throw error;
        }
      }
      throw new Error('Bagian video tidak berhasil diunduh.');
    }));
    if (results.some(result => result.status === 'rejected')) return undefined;
    const data = Buffer.concat(results.map(result => (result as PromiseFulfilledResult<Buffer>).value));
    return data.length === total && data.toString('ascii', 4, 8) === 'ftyp' ? data : undefined;
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  }
}

function h3Error(response: VideoResponse): string {
  return typeof response.error === 'string' ? response.error : response.error?.message || 'Generasi video gagal di server.';
}

function notifyState(response: VideoResponse, onUpdate?: (state: H3JobState) => void) {
  if (typeof response.id !== 'string' || !['queued', 'in_progress', 'completed'].includes(String(response.status))) return;
  const progress = typeof response.progress === 'number' && Number.isFinite(response.progress) ? Math.max(0, Math.min(100, Math.round(response.progress))) : 0;
  onUpdate?.({ id: response.id, status: response.status as H3JobState['status'], progress });
}

function waitForPoll(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('Pemantauan MiniMax H3 dihentikan.')); return; }
    const abort = () => { clearTimeout(timer); reject(new Error('Pemantauan MiniMax H3 dihentikan.')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 5000);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Wait only for H3 metadata. The MP4 remains on the GPU. */
export async function waitMinimaxH3Video(
  config: MinimaxH3Config | undefined,
  videoId: string,
  signal?: AbortSignal,
  onUpdate?: (state: H3JobState) => void,
  initial?: VideoResponse,
): Promise<H3VideoFile> {
  if (!config || !await minimaxH3Available(config)) throw new Error('MiniMax H3 belum dikonfigurasi.');
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(videoId)) throw new Error('ID job MiniMax H3 tidak valid.');
  const videosUrl = minimaxH3VideosUrl(config.url);
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-status-'));
  try {
    const metadata = join(work, 'job.json');
    let response = initial;
    const started = Date.now();
    let pollFailures = 0;
    while (true) {
      if (!response) {
        try {
          await curlToFile(config, `${videosUrl}/${encodeURIComponent(videoId)}`, metadata, [], signal);
          response = await readResponse(metadata);
          pollFailures = 0;
        } catch (error) {
          if (signal?.aborted) throw error;
          if (/MiniMax H3 gagal \(HTTP (?:400|404|422)\)/.test(error instanceof Error ? error.message : '')) throw new Error(`Job MiniMax H3 ditolak server. ID server: ${videoId}. ${error instanceof Error ? error.message : ''}`);
          if (++pollFailures > 3) throw new Error(`Gagal memantau MiniMax H3. ID server: ${videoId}. ${error instanceof Error ? error.message : ''}`);
        }
      }
      if (response) {
        if (response.id !== videoId) throw new Error(`Respons status MiniMax H3 tidak cocok dengan ID server ${videoId}.`);
        if (response.status === 'failed') throw new Error(`MiniMax H3 gagal (${videoId}): ${h3Error(response)}`);
        if (!['queued', 'in_progress', 'completed'].includes(String(response.status))) throw new Error(`Status MiniMax H3 tidak dikenal. ID server: ${videoId}.`);
        notifyState(response, onUpdate);
        if (response.status === 'completed' && typeof response.file_name === 'string' && /^video_gen_[0-9a-f]{32}\.mp4$/.test(response.file_name)) return { id: videoId, fileName: response.file_name };
      }
      if (Date.now() - started > 7_200_000) throw new Error(`MiniMax H3 melewati batas pemantauan dua jam. ID server: ${videoId}.`);
      await waitForPoll(signal);
      response = undefined;
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function referenceForms(references: H3Reference[]): string[] {
  if (references.length < 1 || references.length > 9) throw new Error('MiniMax H3 memerlukan 1 sampai 9 gambar referensi.');
  const field = references.length === 1 ? 'input_reference' : 'input_references';
  return references.flatMap(reference => ['-F', `${field}=@${reference.path}`]);
}

/** Submit ordered Ref2VA images without downloading the resulting MP4. */
export async function submitMinimaxH3Video(
  config: MinimaxH3Config | undefined,
  input: { prompt: string; references: H3Reference[]; size: string; seconds: number; seed?: number; h3Crf?: 18 | 20 | 23 },
  signal?: AbortSignal,
  onUpdate?: (state: H3JobState) => void,
): Promise<string> {
  if (!config || !await minimaxH3Available(config)) throw new Error('MiniMax H3 belum dikonfigurasi. Isi URL, user, password, dan path sertifikat CA.');
  const forms = referenceForms(input.references);
  const crf = [18, 20, 23].includes(input.h3Crf ?? 18) ? input.h3Crf ?? 18 : 18;
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-submit-'));
  try {
    const metadata = join(work, 'job.json');
    await curlToFile(config, minimaxH3VideosUrl(config.url), metadata, ['-X', 'POST', ...forms, '--form-string', `model=${MINIMAX_H3_MODEL}`, '--form-string', `prompt=${input.prompt}`, '--form-string', `extra_params=${JSON.stringify({ task: 'ref2va', preencode_mp4: true, video_codec_options: { preset: 'medium', crf: String(crf) } })}`, '--form-string', `size=${input.size}`, '--form-string', `seconds=${Math.max(4, input.seconds)}`, ...(input.seed === undefined ? [] : ['--form-string', `seed=${input.seed}`])], signal);
    const response = await readResponse(metadata);
    if (typeof response.id !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(response.id)) throw new Error('MiniMax H3 tidak mengembalikan ID job yang valid. Jangan ulangi POST sebelum memeriksa server.');
    notifyState(response, onUpdate);
    if (response.status === 'failed') throw new Error(`MiniMax H3 gagal (${response.id}): ${h3Error(response)}`);
    if (!['queued', 'in_progress', 'completed'].includes(String(response.status))) throw new Error(`MiniMax H3 mengembalikan status job tidak dikenal (${response.id}).`);
    return response.id;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function downloadMinimaxH3Video(
  config: MinimaxH3Config | undefined,
  videoId: string,
  signal?: AbortSignal,
  onUpdate?: (state: H3JobState) => void,
  initial?: VideoResponse,
): Promise<{ data: string; mimeType: string }> {
  if (!config || !await minimaxH3Available(config)) throw new Error('MiniMax H3 belum dikonfigurasi.');
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(videoId)) throw new Error('ID job MiniMax H3 tidak valid.');
  const videosUrl = minimaxH3VideosUrl(config.url);
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-download-'));
  try {
    const metadata = join(work, 'job.json');
    const output = join(work, 'output.mp4');
    let response = initial;
    if (!response) {
      await curlToFile(config, `${videosUrl}/${encodeURIComponent(videoId)}`, metadata, [], signal);
      response = await readResponse(metadata);
    }
    if (response.id !== videoId) throw new Error(`Respons status MiniMax H3 tidak cocok dengan ID server ${videoId}.`);
    if (response.status === 'failed') throw new Error(`MiniMax H3 gagal (${videoId}): ${h3Error(response)}`);
    if (!['queued', 'in_progress', 'completed'].includes(String(response.status))) throw new Error(`Status MiniMax H3 tidak dikenal. ID server: ${videoId}.`);
    notifyState(response, onUpdate);
    const started = Date.now();
    let pollFailures = 0;
    while (response.status !== 'completed' || !response.file_name) {
      if (Date.now() - started > 7_200_000) throw new Error(`MiniMax H3 melewati batas pemantauan dua jam. ID server: ${videoId}.`);
      await waitForPoll(signal);
      try {
        await curlToFile(config, `${videosUrl}/${encodeURIComponent(videoId)}`, metadata, [], signal);
        response = await readResponse(metadata);
        pollFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (/MiniMax H3 gagal \(HTTP (?:400|404|422)\)/.test(error instanceof Error ? error.message : '')) throw new Error(`Job MiniMax H3 ditolak server. ID server: ${videoId}. ${error instanceof Error ? error.message : ''}`);
        if (++pollFailures <= 3) continue;
        throw new Error(`Gagal memantau MiniMax H3. ID server: ${videoId}. ${error instanceof Error ? error.message : ''}`);
      }
      if (response.id !== videoId) throw new Error(`Respons status MiniMax H3 tidak cocok dengan ID server ${videoId}.`);
      if (response.status === 'failed') throw new Error(`MiniMax H3 gagal (${videoId}): ${h3Error(response)}`);
      if (!['queued', 'in_progress', 'completed'].includes(String(response.status))) throw new Error(`Status MiniMax H3 tidak dikenal. ID server: ${videoId}.`);
      notifyState(response, onUpdate);
    }
    const ranged = await downloadInRanges(config, `${videosUrl}/${encodeURIComponent(videoId)}/content`, work, signal);
    if (ranged) return { data: ranged.toString('base64'), mimeType: 'video/mp4' };
    let downloadError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const partial = await Bun.file(output).exists() && Bun.file(output).size > 0;
        await curlToFile(config, `${videosUrl}/${encodeURIComponent(videoId)}/content`, output, partial ? ['--continue-at', '-'] : [], signal);
        downloadError = undefined;
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        downloadError = error;
        if (/byte ranges|cannot resume|resume from/i.test(error instanceof Error ? error.message : '')) await rm(output, { force: true });
        await waitForPoll(signal);
      }
    }
    if (downloadError) throw new Error(`Video selesai di server tetapi unduhan gagal. ID server: ${videoId}. ${downloadError instanceof Error ? downloadError.message : ''}`);
    const data = await readFile(output);
    if (data.length < 12 || data.toString('ascii', 4, 8) !== 'ftyp') throw new Error(`MiniMax H3 tidak mengembalikan MP4 yang valid. ID server: ${videoId}.`);
    return { data: data.toString('base64'), mimeType: 'video/mp4' };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function streamMinimaxH3Video(config: MinimaxH3Config | undefined, videoId: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  if (!config || !await minimaxH3Available(config)) throw new Error('MiniMax H3 belum dikonfigurasi.');
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(videoId)) throw new Error('ID job MiniMax H3 tidak valid.');
  const videosUrl = minimaxH3VideosUrl(config.url);
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-check-'));
  try {
    const metadata = join(work, 'job.json');
    await curlToFile(config, `${videosUrl}/${encodeURIComponent(videoId)}`, metadata, [], signal);
    const response = await readResponse(metadata);
    if (response.id !== videoId || response.status !== 'completed' || !response.file_name) throw new Error('File MiniMax H3 belum siap di server.');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  const proc = Bun.spawn([config.curlBinary || 'curl', '--silent', '--show-error', '--fail', '--max-time', '7200', '--config', '-', `${videosUrl}/${encodeURIComponent(videoId)}/content`], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', signal });
  proc.stdin.write(`user = ${curlConfigValue(`${config.username}:${config.password}`)}\ncacert = ${curlConfigValue(config.caCert)}\n`);
  proc.stdin.end();
  const reader = proc.stdout.getReader();
  const stderr = new Response(proc.stderr).text();
  let first: Awaited<ReturnType<typeof reader.read>>;
  try {
    first = await reader.read();
    if (first.done) {
      const exitCode = await proc.exited;
      throw new Error(`Server MiniMax tidak mengirim MP4 (curl ${exitCode}): ${(await stderr).trim().slice(0, 300)}`);
    }
  } catch (error) {
    proc.kill();
    await reader.cancel().catch(() => {});
    throw error;
  }
  return new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(first.value); },
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (!chunk.done) { controller.enqueue(chunk.value); return; }
        const exitCode = await proc.exited;
        if (exitCode !== 0) throw new Error(`Unduhan MiniMax H3 gagal: ${(await stderr).trim().slice(0, 300)}`);
        controller.close();
      } catch (error) { controller.error(error); }
    },
    async cancel() { proc.kill(); await reader.cancel().catch(() => {}); },
  });
}

export async function generateMinimaxH3Video(
  config: MinimaxH3Config | undefined,
  input: { prompt: string; references: H3Reference[]; size: string; seconds: number; seed?: number; h3Crf?: 18 | 20 | 23 },
  signal?: AbortSignal,
  onUpdate?: (state: H3JobState) => void,
): Promise<{ data: string; mimeType: string }> {
  if (!config || !await minimaxH3Available(config)) throw new Error('MiniMax H3 belum dikonfigurasi. Isi URL, user, password, dan path sertifikat CA.');
  const forms = referenceForms(input.references);
  const crf = [18, 20, 23].includes(input.h3Crf ?? 18) ? input.h3Crf ?? 18 : 18;
  const videosUrl = minimaxH3VideosUrl(config.url);
  const work = await mkdtemp(join(tmpdir(), 'drado-h3-'));
  try {
    const metadata = join(work, 'job.json');
    await curlToFile(config, videosUrl, metadata, ['-X', 'POST', ...forms, '--form-string', `model=${MINIMAX_H3_MODEL}`, '--form-string', `prompt=${input.prompt}`, '--form-string', `extra_params=${JSON.stringify({ task: 'ref2va', preencode_mp4: true, video_codec_options: { preset: 'medium', crf: String(crf) } })}`, '--form-string', `size=${input.size}`, '--form-string', `seconds=${Math.max(4, input.seconds)}`, ...(input.seed === undefined ? [] : ['--form-string', `seed=${input.seed}`])], signal);
    let response = await readResponse(metadata);
    if (typeof response.id !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(response.id)) throw new Error('MiniMax H3 tidak mengembalikan ID job yang valid. Jangan ulangi POST sebelum memeriksa server.');
    const videoId = response.id;
    notifyState(response, onUpdate);
    if (response.status === 'failed') throw new Error(`MiniMax H3 gagal (${videoId}): ${h3Error(response)}`);
    if (!['queued', 'in_progress', 'completed'].includes(String(response.status))) throw new Error(`MiniMax H3 mengembalikan status job tidak dikenal (${videoId}).`);
    return downloadMinimaxH3Video(config, videoId, signal, onUpdate, response);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
