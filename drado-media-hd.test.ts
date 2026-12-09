import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createMediaRouter } from './drado-media';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

test('new image jobs and legacy Auto/2K requests send HD 1K to Gemini and persist it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-hd-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const sizes: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    sizes.push(body.generationConfig.imageConfig.imageSize);
    expect(body.generationConfig.imageConfig.aspectRatio).toBe('9:16');
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC9sAAAAASUVORK5CYII=' } }] } }] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-3-pro-image', videoModel: 'fixture' } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  let index = 0;
  for (const imageSize of [undefined, '1K', '2K', 'auto']) {
    const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', messageId: 'assistant', targetId: `S${++index}`, prompt: 'A cinematic frame', aspectRatio: '9:16', imageSize }) });
    expect(response.status).toBe(202);
    const { job } = await response.json() as any;
    expect(job.imageSize).toBe('1K');
    let completed = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const saved = jobs.find((item: any) => item.id === job.id);
      if (saved.status !== 'running') {
        expect(saved.status).toBe('completed');
        expect(saved.imageSize).toBe('1K');
        completed = true;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    expect(completed).toBe(true);
  }
  const invalid = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', messageId: 'assistant', targetId: 'invalid', prompt: 'Frame', imageSize: '4K' }) });
  expect(invalid.status).toBe(400);
  expect(sizes).toEqual(['1K', '1K', '1K', '1K']);
});

test('consecutive storyboard images use the previous board as a visual continuity reference', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-storyboard-image-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const requests: any[][] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    requests.push(body.contents[0].parts);
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC9sAAAAASUVORK5CYII=' } }] } }] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { messages: [{ id: 'assistant', role: 'assistant' }, { id: 'other', role: 'assistant' }] } : undefined, config: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-3-pro-image', videoModel: 'fixture' } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  async function create(messageId: string, targetId: string, prompt: string) {
    const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', messageId, targetId, prompt, aspectRatio: '9:16' }) });
    expect(response.status).toBe(202);
    const { job } = await response.json() as any;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const saved = jobs.find((item: any) => item.id === job.id);
      if (saved.status !== 'running') { expect(saved.status).toBe('completed'); return; }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Storyboard image fixture timed out');
  }
  await create('assistant', 'shot:1', 'STORYBOARD_ID: STORYBOARD_EP01_C01_01\nPanel 5: Ibu holds the paper.');
  await create('assistant', 'shot:2', 'STORYBOARD_ID: STORYBOARD_EP01_C02_01\nCONTINUITY SOURCE: previous storyboard S01 Panel 5 → current storyboard Panel 1');
  expect(requests[0]).toHaveLength(1);
  expect(requests[1]).toHaveLength(3);
  expect(requests[1][0].text).toContain('Match ONLY its numbered Panel 5 still to this storyboard\'s numbered Panel 1 still');
  expect(requests[1][1].text).toContain('Previous storyboard image');
  expect(requests[1][2].inlineData.mimeType).toBe('image/png');
  await create('other', 'shot:2', 'STORYBOARD_ID: STORYBOARD_EP01_C02_01\nCONTINUITY SOURCE: previous storyboard S01 Panel 5 → current storyboard Panel 1');
  expect(requests[2]).toHaveLength(3);
  await create('assistant', 'shot:3', 'STORYBOARD_ID: STORYBOARD_EP01_C03_01\nCONTINUITY BREAK: next morning');
  expect(requests[3]).toHaveLength(1);
  await create('other', 'shot:3', 'STORYBOARD_ID: STORYBOARD_EP01_C03_01\nCONTINUITY SOURCE: previous storyboard S02 Panel 5 → current storyboard Panel 1\nCONTINUITY BREAK: next morning');
  expect(requests[4]).toHaveLength(1);
});

test('storyboard binds a named character to its master sheet even after a face anchor is generated', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-character-master-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const masterData = Buffer.from('master-view-image').toString('base64');
  const faceData = Buffer.from('face-anchor-image').toString('base64');
  const requests: any[][] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, options: RequestInit) => {
    const parts = JSON.parse(String(options.body)).contents[0].parts;
    requests.push(parts);
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: parts[0].text.includes('CHARACTER_MASTER_FIVE_VIEW_LOCK_V1:') ? masterData : faceData } }] } }] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { workflow: 'storyboard', messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-image', videoModel: 'gemini-omni' } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  const post = (targetId: string, prompt: string, assetId?: string) => app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', messageId: 'assistant', targetId, prompt, assetId, aspectRatio: '16:9' }) });
  const boardPrompt = 'STORYBOARD_ID: STORYBOARD_EP01_C01_01\nSPEAKER_ID: CHAR_RANIA_01';
  const missing = await post('shot:1', boardPrompt);
  expect(missing.status).toBe(400);
  expect((await missing.json() as any).error).toContain('CHAR_RANIA_01');
  async function create(targetId: string, prompt: string, assetId?: string) {
    const response = await post(targetId, prompt, assetId);
    expect(response.status).toBe(202);
    const { job } = await response.json() as any;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const saved = jobs.find((item: any) => item.id === job.id);
      if (saved.status !== 'running') { expect(saved.status).toBe('completed'); return; }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Character master fixture timed out');
  }
  await create('asset:CHAR_RANIA_01:face', 'FACE ANCHOR: Rania', 'CHAR_RANIA_01');
  const faceOnly = await post('shot:1', boardPrompt);
  expect(faceOnly.status).toBe(400);
  expect((await faceOnly.json() as any).error).toContain('CHAR_RANIA_01');
  await create('asset:CHAR_RANIA_01:master', 'CHARACTER_ID: CHAR_RANIA_01', 'CHAR_RANIA_01');
  await create('asset:CHAR_RANIA_01:face:2', 'FACE ANCHOR: Rania again', 'CHAR_RANIA_01');
  await create('shot:1', boardPrompt);
  expect(requests[1][0].text).toContain('CHARACTER_MASTER_FIVE_VIEW_LOCK_V1:');
  expect(requests[1][0].text).toContain('full body anatomical LEFT profile');
  expect(requests[3][0].text).toContain('STORYBOARD_CHARACTER_MASTER_BINDING_V1:');
  expect(requests[3][2].inlineData.data).toBe(masterData);
});

test('storyboard video uses the board as a reference, not a start frame', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-omni-anchor-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC9sAAAAASUVORK5CYII=';
  let videoBody: any;
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, options: RequestInit) => {
    if (String(url).endsWith('/interactions')) {
      videoBody = JSON.parse(String(options.body));
      return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', data: 'AAAA', mime_type: 'video/mp4' }] }] });
    }
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { workflow: 'storyboard', engines: { script: 'hermes', image: 'gemini', video: 'gemini' }, messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-image', videoModel: 'gemini-omni' } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  const post = (kind: 'image' | 'video', prompt: string, aspectRatio = '9:16') => app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind, messageId: 'assistant', targetId: 'shot:1', prompt, aspectRatio }) });
  async function wait(jobId: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const job = jobs.find((item: any) => item.id === jobId);
      if (job.status !== 'running') return job;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Media fixture timed out');
  }
  const board = await post('image', 'STORYBOARD_ID: STORYBOARD_EP01_C01_01\nBOARD_ASPECT_RATIO: 9:16');
  expect(board.status).toBe(202);
  expect((await wait((await board.json() as any).job.id)).status).toBe('completed');
  const video = await post('video', 'OMNI FLASH — VIDEO PROMPT');
  expect(video.status).toBe(202);
  expect((await wait((await video.json() as any).job.id)).status).toBe('completed');
  expect(videoBody.input[0].type).toBe('image');
  expect(videoBody.input[0].data).toBe(png);
  expect(videoBody.input[1].text).toContain('STORYBOARD REFERENCE');
  expect(videoBody.input[1].text).toContain('MULTI_PERSON_OTS');
  expect(videoBody.input[1].text).toContain('exactly one instance of each visible character');
  expect(videoBody.input[1].text).toContain('Follow the video\'s fixed camera and cast limits');
  expect(videoBody.input[1].text).not.toContain('attached horizontal five-panel');
  expect(videoBody.input[1].text).toContain('STATIC_SET_ANCHORS');
  expect(videoBody.input[1].text).toContain('OMNI_SPEAKER_TURN_LOCK_V1:');
  expect(videoBody.input[1].text).toContain('OMNI_EMOTIONAL_CAUSALITY_LOCK_V1:');
  expect(videoBody.input[1].text).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:');
  expect(videoBody.input[1].text).toContain('No subtitles, captions, text overlays');
  expect(videoBody.input[1].text).toContain('No background music, score, soundtrack');
  expect(videoBody.input[1].text).toContain('including the final shot of the previous episode');
  expect(videoBody.input[1].text).toContain('Show a brief, visible preacting beat before each speech window');
  expect(videoBody.input[1].text).toContain('Speak each unique LINE_ID only once');
  expect(videoBody.input[1].text).toContain('all other characters stay vocally silent');
  expect(videoBody.generation_config.video_config.task).toBe('reference_to_video');
  expect(videoBody.response_format.aspect_ratio).toBe('9:16');
});

test('storyboard Hanoman video requires a generated board reference', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-hanoman-anchor-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { workflow: 'storyboard', engines: { script: 'hermes', image: 'gemini', video: 'hanoman' }, messages: [{ id: 'assistant', role: 'assistant' }] } : undefined });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'video', messageId: 'assistant', targetId: 'shot:1', prompt: 'OMNI', aspectRatio: '9:16' }) });
  expect(response.status).toBe(400);
  expect((await response.json() as any).error).toContain('Generate lembar storyboard lima panel');
});

test('ordinary shot binds its named master, defaults to 9:16, and carries master details into Omni', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-master-lock-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const png = Buffer.from('fixture-image').toString('base64');
  const requests: any[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    requests.push(body);
    if (String(url).endsWith('/interactions')) return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', data: 'AAAA', mime_type: 'video/mp4' }] }] });
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-image', videoModel: 'gemini-omni' } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  async function post(kind: 'image' | 'video', targetId: string, prompt: string, assetId?: string) {
    const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind, messageId: 'assistant', targetId, prompt, assetId }) });
    expect(response.status).toBe(202);
    const { job } = await response.json() as any;
    expect(job.aspectRatio).toBe('9:16');
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const saved = jobs.find((item: any) => item.id === job.id);
      if (saved.status !== 'running') { expect(saved.status).toBe('completed'); return; }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Media fixture timed out');
  }
  await post('image', 'asset:CHAR_RANIA_01:master', 'CHAR_RANIA_01 has an angular face, warm brown skin, a black hijab and a blue cotton coat.', 'CHAR_RANIA_01');
  await post('image', 'shot:1', 'Show CHAR_RANIA_01 reaching for the door.');
  expect(requests[1].contents[0].parts[0].text).toContain('NANO_MASTER_REFERENCE_LOCK_V1:');
  expect(requests[1].contents[0].parts[1].text).toContain('Project reference CHAR_RANIA_01');
  expect(requests[1].contents[0].parts[2].inlineData.data).toBe(png);
  await post('video', 'shot:1', 'OMNI FLASH — VIDEO PROMPT');
  expect(requests[2].input[1].text).toContain('OMNI_MASTER_REFERENCE_LOCK_V1:');
  expect(requests[2].input[1].text).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:');
  expect(requests[2].input[1].text).toContain('CANONICAL GENERATED MASTER SPECIFICATIONS');
  expect(requests[2].input[1].text).toContain('angular face, warm brown skin');
  expect(requests[2].response_format.aspect_ratio).toBe('9:16');
  const missingMaster = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'video', messageId: 'assistant', targetId: 'shot:1', prompt: 'Animate CHAR_UNKNOWN_01.' }) });
  expect(missingMaster.status).toBe(400);
  expect((await missingMaster.json() as any).error).toContain('CHAR_UNKNOWN_01');
  const wrongRatio = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'video', messageId: 'assistant', targetId: 'shot:1', prompt: 'OMNI', aspectRatio: '16:9' }) });
  expect(wrongRatio.status).toBe(400);
});

test('Omniroute refuses a referenced shot because its image endpoint cannot attach master files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-omniroute-master-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const png = Buffer.from('fixture-image').toString('base64');
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] })) as unknown as typeof fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  let imageEngine: 'gemini' | 'omniroute' = 'gemini';
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { engines: { script: 'hermes', image: imageEngine }, messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-image', videoModel: 'gemini-omni', omniroute: { baseUrl: 'https://fixture.invalid', apiKey: '', model: 'antigravity/gemini-3.1-flash-image' } } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  const master = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', messageId: 'assistant', targetId: 'asset:CHAR_RANIA_01:0', assetId: 'CHAR_RANIA_01', prompt: '@CHAR_RANIA_01 Rania master' }) });
  expect(master.status).toBe(202);
  const masterId = (await master.json() as any).job.id;
  for (let attempt = 0; attempt < 100; attempt++) {
    const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
    if (jobs.find((job: any) => job.id === masterId)?.status === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  imageEngine = 'omniroute';
  const shot = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', messageId: 'assistant', targetId: 'shot:1', prompt: 'Show CHAR_RANIA_01 at the door.' }) });
  expect(shot.status).toBe(400);
  expect((await shot.json() as any).error).toContain('belum mendukung lampiran gambar master/reference');
});
