import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createMediaRouter } from './drado-media';

test('storyboard project sends the clean first frame and only visible character masters to H3', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-h3-media-'));
  const calls = join(directory, 'calls.jsonl');
  const cert = join(directory, 'ca.crt');
  const curl = join(directory, 'curl');
  writeFileSync(cert, 'fixture');
  writeFileSync(curl, `#!/usr/bin/env bun
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const url = new URL(args.at(-1));
const output = args[args.indexOf('-o') + 1];
const forms = args.flatMap((arg, index) => args[index - 1] === '-F' ? [arg] : []);
const params = args.flatMap((arg, index) => args[index - 1] === '--form-string' ? [arg] : []);
const prompt = args.find(arg => arg.startsWith('prompt=')) || '';
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ path: url.pathname, forms, params, prompt }) + '\\n');
const data = url.pathname.endsWith('/content') ? Buffer.from('000000106674797069736f6d00000000000000086d6f6f76', 'hex') : Buffer.from(JSON.stringify({ id: 'video_gen_00000000000000000000000000000000', status: 'completed', progress: 100, file_name: 'video_gen_00000000000000000000000000000000.mp4' }));
writeFileSync(output, data);
process.stdout.write('200');
`);
  chmodSync(curl, 0o755);
  const content = [
    '## ASSET NAME FOR FLOW: CHAR_SALSA_01', 'Master Salsa.',
    '## ASSET NAME FOR FLOW: LOC_APARTMENT_01', 'Master apartment.',
    '## ASSET NAME FOR FLOW: PROP_GELAS_01', 'Master glass.',
    '## S01', 'STORYBOARD_ID: STORYBOARD_EP01_C01_01',
  ].join('\n');
  const media = createMediaRouter({
    directory,
    getSession: id => id === 'fixture' ? { workflow: 'storyboard', engines: { script: 'hermes', image: 'gemini', video: 'minimax_h3' }, messages: [{ id: 'assistant', role: 'assistant', content }] } : undefined,
    config: { apiKey: '', baseUrl: '', imageModel: '', videoModel: '', minimaxH3: { url: 'https://fixture.invalid/v1/videos', username: 'fixture', password: 'fixture', caCert: cert, curlBinary: curl } },
  });
  try {
    const app = new Hono().route('/sessions/:id/media', media.router);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC9sAAAAASUVORK5CYII=', 'base64');
    for (const assetId of ['CHAR_SALSA_01', 'LOC_APARTMENT_01', 'PROP_GELAS_01']) {
      const form = new FormData();
      form.set('messageId', 'assistant'); form.set('assetId', assetId); form.set('file', new File([png], `${assetId}.png`, { type: 'image/png' }));
      const response = await app.request('/sessions/fixture/media/masters/upload', { method: 'POST', body: form });
      expect(response.status).toBe(201);
    }
    const board = new FormData();
    board.set('messageId', 'assistant'); board.set('targetId', 'shot:1'); board.set('prompt', 'STORYBOARD_ID: STORYBOARD_EP01_C01_01'); board.set('file', new File([png], 'board.png', { type: 'image/png' }));
    expect((await app.request('/sessions/fixture/media/storyboards/upload', { method: 'POST', body: board })).status).toBe(201);
    const first = new FormData();
    first.set('messageId', 'assistant'); first.set('targetId', 'shot:1'); first.set('prompt', 'CLEAN START FRAME: Salsa in the apartment.'); first.set('file', new File([png, Buffer.from([1])], 'first.png', { type: 'image/png' }));
    expect((await app.request('/sessions/fixture/media/keyframes/upload', { method: 'POST', body: first })).status).toBe(201);
    const prompt = 'MINIMAX_H3_VIDEO_LOCK_V2:\nDURATION: 6s\nCAST: CHAR_SALSA_01.\nACTION: @CHAR_SALSA_01 sets @PROP_GELAS_01 on a table in @LOC_APARTMENT_01.\nLINE_ID: L1 | SPEAKER_ID: CHAR_SALSA_01 | EXACT_LINE: "Saya kecewa."';
    const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'video', messageId: 'assistant', targetId: 'shot:1', prompt, aspectRatio: '9:16', resolution: '1080p', h3Crf: 18, seed: 42, seconds: 10 }) });
    expect(response.status).toBe(202);
    const { job } = await response.json() as { job: { id: string } };
    let result: { status: string; error?: string; url?: string; driveStatus?: string; seconds?: number; resolution?: string; h3Crf?: number; seed?: number } | undefined;
    for (let attempt = 0; attempt < 500; attempt++) {
      const data = await (await app.request('/sessions/fixture/media')).json() as { jobs: Array<{ id: string; status: string; error?: string; url?: string; driveStatus?: string }> };
      result = data.jobs.find(item => item.id === job.id);
      if (result?.status !== 'running') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(result?.status).toBe('completed');
    expect(result?.seconds).toBe(6);
    expect(result?.resolution).toBe('1080p');
    expect(result?.h3Crf).toBe(18);
    expect(result?.seed).toBe(42);
    expect(result?.url).toBeUndefined();
    const sent = readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { path: string; forms: string[]; params: string[]; prompt: string });
    expect(sent[0].path).toBe('/v1/videos');
    expect(sent[0].forms).toHaveLength(2);
    expect(sent[0].forms[0]).toMatch(/^input_references=@.*shot_1_keyframe_upload_/);
    expect(sent[0].forms[1]).toMatch(/^input_references=@.*CHAR_SALSA_01_upload_/);
    expect(sent[0].forms.join(' ')).not.toMatch(/LOC_APARTMENT|PROP_GELAS|board\.png/);
    expect(sent[0].params).toContain('seed=42');
    expect(sent[0].params.some(item => item.includes('"crf":"18"'))).toBe(true);
    expect(sent[0].params).toContain('size=1088x1920');
    expect(sent[0].params).toContain('seconds=6');
    expect(sent[0].prompt).toContain('<Picture 1>: faces, scene, wardrobe and composition.');
    expect(sent[0].prompt).toContain('<Picture 2>: Salsa identity guide.');
    expect(sent[0].prompt).toContain('No wardrobe changes or reframing.');
    expect(sent[0].prompt).toContain('[reference generation]');
    expect(sent[0].prompt).toContain('Salsa sets gelas on a table');
    expect(sent[0].prompt).not.toMatch(/STORYBOARD|CHAR_SALSA_01|LOC_APARTMENT_01|PROP_GELAS_01|board\.png/i);
    expect(sent[0].prompt).toContain('subtitles or text.');
    expect(sent.every(item => !item.path.endsWith('/content'))).toBe(true);
  } finally { media.close(); rmSync(directory, { recursive: true, force: true }); }
}, 10_000);
