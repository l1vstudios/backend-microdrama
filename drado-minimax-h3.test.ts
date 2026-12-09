import { afterEach, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MINIMAX_H3_MODEL, downloadMinimaxH3Video, generateMinimaxH3Video, streamMinimaxH3Video, waitMinimaxH3Video } from './drado-minimax-h3';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test('async H3 sends one POST, saves server ID, then retrieves MP4; recovery only uses GET', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-h3-mock-'));
  directories.push(directory);
  const calls = join(directory, 'calls.txt');
  const postArgs = join(directory, 'post-args.json');
  const cert = join(directory, 'ca.crt');
  const reference = join(directory, 'frame.jpg');
  writeFileSync(cert, 'fixture');
  writeFileSync(reference, 'fixture image');
  writeFileSync(join(directory, 'curl'), `#!/usr/bin/env python3
import json, os, sys
from urllib.parse import urlparse
args = sys.argv[1:]
out = args[args.index('-o') + 1] if '-o' in args else None
path = urlparse(args[-1]).path
method = args[args.index('-X') + 1] if '-X' in args else 'GET'
with open(${JSON.stringify(calls)}, 'a') as log:
    log.write(method + ' ' + path + ' refs=' + str(sum(arg.startswith('input_reference=@') for arg in args)) + '\\n')
if method == 'POST':
    with open(${JSON.stringify(postArgs)}, 'w') as target:
        json.dump(args, target)
if path.endswith('/content'):
    data = b'\\x00\\x00\\x00\\x10ftypisom\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x08moov'
elif method == 'POST':
    data = json.dumps({'id': 'video_gen_fixture', 'status': 'queued', 'progress': 0}).encode()
else:
    data = json.dumps({'id': 'video_gen_fixture', 'status': 'completed', 'progress': 100, 'file_name': 'video_gen_fixture.mp4'}).encode()
if out:
    with open(out, 'wb') as target:
        target.write(data)
    sys.stdout.write('200')
else:
    sys.stdout.buffer.write(data)
`);
  chmodSync(join(directory, 'curl'), 0o755);
  const config = { url: 'https://fixture.invalid/v1/videos/sync', username: 'fixture', password: 'fixture', caCert: cert, curlBinary: join(directory, 'curl') };
  const updates: string[] = [];
  const generated = await generateMinimaxH3Video(config, { prompt: 'A short scene', references: [{ id: 'CLEAN_START_FRAME', path: reference }], size: '768x1344', seconds: 10 }, undefined, state => updates.push(state.id));
  expect(generated.mimeType).toBe('video/mp4');
  expect(updates).toContain('video_gen_fixture');
  const fields = JSON.parse(readFileSync(postArgs, 'utf8')) as string[];
  expect(fields).toContain(`model=${MINIMAX_H3_MODEL}`);
  expect(fields).toContain('seconds=10');
  expect(fields.filter(field => field.startsWith('input_reference=@'))).toHaveLength(1);
  expect(fields.some(field => field.startsWith('guide_files=') || field.startsWith('timeline_guides=') || field === 'quality=lossless')).toBe(false);
  expect(readFileSync(calls, 'utf8').trim().split('\n')).toEqual([
    'POST /v1/videos refs=1',
    'GET /v1/videos/video_gen_fixture refs=0',
    'GET /v1/videos/video_gen_fixture/content refs=0',
  ]);

  await downloadMinimaxH3Video(config, 'video_gen_fixture');
  expect(readFileSync(calls, 'utf8').trim().split('\n').slice(3)).toEqual([
    'GET /v1/videos/video_gen_fixture refs=0',
    'GET /v1/videos/video_gen_fixture/content refs=0',
  ]);

  const streamed = await new Response(await streamMinimaxH3Video(config, 'video_gen_fixture')).arrayBuffer();
  expect(Buffer.from(streamed).toString('ascii', 4, 8)).toBe('ftyp');
  expect(readFileSync(calls, 'utf8').trim().split('\n').slice(5)).toEqual([
    'GET /v1/videos/video_gen_fixture refs=0',
    'GET /v1/videos/video_gen_fixture/content refs=0',
  ]);
}, 10_000);

test('direct download reports an upstream failure before returning a video stream', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-h3-direct-error-'));
  directories.push(directory);
  const cert = join(directory, 'ca.crt');
  const curl = join(directory, 'curl');
  writeFileSync(cert, 'fixture');
  writeFileSync(curl, `#!/usr/bin/env python3
import json, sys
args = sys.argv[1:]
if args[-1].endswith('/content'):
    sys.stderr.write('upstream file temporarily unavailable')
    sys.exit(22)
with open(args[args.index('-o') + 1], 'w') as target:
    json.dump({'id': 'video_gen_fixture', 'status': 'completed', 'file_name': 'video_gen_fixture.mp4'}, target)
sys.stdout.write('200')
`);
  chmodSync(curl, 0o755);
  await expect(streamMinimaxH3Video({ url: 'https://fixture.invalid/v1/videos', username: 'fixture', password: 'fixture', caCert: cert, curlBinary: curl }, 'video_gen_fixture')).rejects.toThrow('upstream file temporarily unavailable');
});

test('failed job displays the server reason even when its stored prompt is long', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-h3-status-error-'));
  directories.push(directory);
  const cert = join(directory, 'ca.crt');
  const curl = join(directory, 'curl');
  writeFileSync(cert, 'fixture');
  writeFileSync(curl, `#!/usr/bin/env python3
import json, sys
args = sys.argv[1:]
with open(args[args.index('-o') + 1], 'w') as target:
    json.dump({'id': 'video_gen_fixture', 'status': 'failed', 'prompt': 'x' * 3000, 'error': {'message': 'reference image aspect ratio must be in [0.4, 2.5]'}}, target)
sys.stdout.write('400')
sys.exit(22)
`);
  chmodSync(curl, 0o755);
  await expect(waitMinimaxH3Video({ url: 'https://fixture.invalid/v1/videos', username: 'fixture', password: 'fixture', caCert: cert, curlBinary: curl }, 'video_gen_fixture'))
    .rejects.toThrow('reference image aspect ratio must be in [0.4, 2.5]');
});

test('completed MP4 is assembled from parallel HTTP byte ranges', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-h3-range-'));
  directories.push(directory);
  const cert = join(directory, 'ca.crt');
  const curl = join(directory, 'curl');
  const source = join(directory, 'source.mp4');
  const calls = join(directory, 'ranges.txt');
  const video = Buffer.concat([Buffer.from('000000106674797069736f6d00000000', 'hex'), Buffer.alloc(5 * 1024 * 1024, 7)]);
  writeFileSync(cert, 'fixture');
  writeFileSync(source, video);
  writeFileSync(curl, `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
out = args[args.index('-o') + 1]
if args[-1].endswith('/content'):
    with open(${JSON.stringify(source)}, 'rb') as file:
        data = file.read()
    requested = args[args.index('--range') + 1]
    start, end = map(int, requested.split('-'))
    with open(${JSON.stringify(calls)}, 'a') as log:
        log.write(requested + '\\n')
    with open(out, 'wb') as file:
        file.write(data[start:end + 1])
    if '--dump-header' in args:
        with open(args[args.index('--dump-header') + 1], 'w') as file:
            file.write('HTTP/1.1 206 Partial Content\\nContent-Range: bytes ' + requested + '/' + str(len(data)) + '\\n')
    sys.stdout.write('206')
else:
    with open(out, 'w') as file:
        json.dump({'id': 'video_gen_fixture', 'status': 'completed', 'file_name': 'video_gen_fixture.mp4'}, file)
    sys.stdout.write('200')
`);
  chmodSync(curl, 0o755);
  const result = await downloadMinimaxH3Video({ url: 'https://fixture.invalid/v1/videos', username: 'fixture', password: 'fixture', caCert: cert, curlBinary: curl }, 'video_gen_fixture');
  expect(Buffer.from(result.data, 'base64')).toEqual(video);
  expect(readFileSync(calls, 'utf8').trim().split('\n').sort()).toEqual(['0-0', '0-1747631', '1747632-3495263', '3495264-5242895'].sort());
}, 10_000);
