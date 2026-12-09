import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createMediaRouter } from './drado-media';
import { compileOrganicVideoPrompt } from './drado-organic-video';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

test('storyboard waits for user confirmation before fetching and renaming the Flow result', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-hanoman-confirm-'));
  const flowDir = join(directory, 'flow');
  mkdirSync(join(flowDir, 'outputs'), { recursive: true });
  writeFileSync(join(flowDir, 'app.py'), '');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const originalFetch = globalThis.fetch;
  let flowStatus = 'idle';
  let confirmationId = '';
  let finishGeneration: ((response: Response) => void) | undefined;
  let generationCalls = 0;
  globalThis.fetch = (async (url: string | URL | Request, options?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/status') return Response.json({ status: flowStatus, confirmation_id: confirmationId });
    if (path === '/api/generate') {
      generationCalls++;
      confirmationId = JSON.parse(String(options?.body)).confirmation_id;
      flowStatus = 'awaiting_confirmation';
      return new Promise<Response>(resolve => { finishGeneration = resolve; });
    }
    if (path === '/api/confirm_generation') {
      writeFileSync(join(flowDir, 'outputs', 'STORYBOARD_EP01_C02_01.png'), 'image');
      flowStatus = 'generating';
      finishGeneration?.(Response.json({ success: true, files: ['STORYBOARD_EP01_C02_01.png'] }));
      return Response.json({ success: true });
    }
    throw new Error(`Unexpected ${path}`);
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = originalFetch; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { workflow: 'storyboard', engines: { script: 'hermes', image: 'hanoman', video: 'hanoman' }, messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: '', baseUrl: '', imageModel: '', videoModel: '', hanoman: { dir: flowDir, url: 'http://127.0.0.1:8000' } } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind: 'image', targetId: 'shot:2', messageId: 'assistant', aspectRatio: '9:16', prompt: 'STORYBOARD_ID: STORYBOARD_EP01_C02_01' }) });
  expect(response.status).toBe(202);
  const { job } = await response.json() as any;
  for (let attempt = 0; attempt < 30; attempt++) {
    const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
    if (jobs.find((item: any) => item.id === job.id)?.awaitingConfirmation) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const waiting = (await (await app.request('/sessions/fixture/media')).json() as any).jobs.find((item: any) => item.id === job.id);
  expect(waiting.awaitingConfirmation).toBe(true);
  expect(waiting.status).toBe('running');
  expect(generationCalls).toBe(1);
  const confirmed = await app.request(`/sessions/fixture/media/${job.id}/confirm`, { method: 'POST', body: '{}' });
  expect(confirmed.status).toBe(200);
  for (let attempt = 0; attempt < 30; attempt++) {
    const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
    if (jobs.find((item: any) => item.id === job.id)?.status === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const completed = (await (await app.request('/sessions/fixture/media')).json() as any).jobs.find((item: any) => item.id === job.id);
  expect(completed.status).toBe('completed');
  expect(generationCalls).toBe(1);
});

test('Hanoman uses generated Flow storyboard and master as video references, ignoring generic @CHAR_ID', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-hanoman-media-'));
  const flowDir = join(directory, 'flow');
  mkdirSync(join(flowDir, 'outputs'), { recursive: true });
  writeFileSync(join(flowDir, 'app.py'), '');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const calls: { path: string; body: any }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, options?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/status') return Response.json({ status: 'idle' });
    const body = JSON.parse(String(options?.body));
    calls.push({ path, body });
    const filename = path === '/api/generate_video' ? 'fixture.mp4' : 'fixture.png';
    writeFileSync(join(flowDir, 'outputs', filename), path === '/api/generate_video' ? 'video' : 'image');
    return Response.json({ success: true, files: [filename], warnings: path === '/api/generate' ? ['Nama aset di Google Flow belum terkonfirmasi.'] : [] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = originalFetch; });
  const session = { workflow: 'storyboard', engines: { script: 'hermes' as const, image: 'hanoman' as const, video: 'hanoman' as const }, messages: [{ id: 'assistant', role: 'assistant' }] };
  const config = { apiKey: '', baseUrl: '', imageModel: '', videoModel: '', videoPromptMode: 'LEGACY' as 'LEGACY' | 'ORGANIC', hanoman: { dir: flowDir, url: 'http://127.0.0.1:8000' } };
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? session : undefined, config });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  async function generate(kind: 'image' | 'video', targetId: string, prompt: string, assetId?: string) {
    const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind, targetId, messageId: 'assistant', prompt, assetId, aspectRatio: '9:16' }) });
    expect(response.status).toBe(202);
    const { job } = await response.json() as any;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const saved = jobs.find((item: any) => item.id === job.id);
      if (saved.status !== 'running') { expect(saved.status).toBe('completed'); return; }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Hanoman fixture timed out');
  }
  await generate('image', 'asset:CHAR_RENO_01:0', 'Character master', 'CHAR_RENO_01');
  await generate('image', 'shot:1', 'STORYBOARD_ID: STORYBOARD_EP01_C01_01\n@CHAR_RENO_01 and generic @CHAR_ID');
  const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
  const storyboardJob = jobs.find((item: any) => item.targetId === 'shot:1');
  expect(storyboardJob.warning).toBe('Nama aset di Google Flow belum terkonfirmasi.');
  const download = await app.request(`/sessions/fixture/media/${storyboardJob.id}/content?download=1`);
  expect(download.headers.get('content-disposition')).toContain('STORYBOARD_EP01_C01_01.png');
  expect(existsSync(join(directory, 'generated', 'STORYBOARD_EP01_C01_01.png'))).toBe(true);
  await generate('image', 'shot:2', 'STORYBOARD_ID: STORYBOARD_EP01_C02_01\n@CHAR_RENO_01\nCONTINUITY SOURCE: previous storyboard S01 Panel 5');
  expect(existsSync(join(directory, 'generated', 'STORYBOARD_EP01_C02_01.png'))).toBe(true);
  const shot2Jobs = await (await app.request('/sessions/fixture/media')).json() as any;
  const shot2Job = shot2Jobs.jobs.find((item: any) => item.targetId === 'shot:2' && item.kind === 'image');
  const shot2Download = await app.request(`/sessions/fixture/media/${shot2Job.id}/content?download=1`);
  expect(shot2Download.headers.get('content-disposition')).toContain('STORYBOARD_EP01_C02_01.png');
  await generate('video', 'shot:2', 'STORYBOARD_ID: STORYBOARD_EP01_C02_01\n@CHAR_RENO_01 and generic @CHAR_ID');
  expect(calls.map(call => call.path)).toEqual(['/api/generate', '/api/generate', '/api/generate', '/api/generate_video']);
  expect(calls[1].body.references).toEqual(['CHAR_RENO_01']);
  expect(calls[2].body.references).toEqual(['CHAR_RENO_01', 'STORYBOARD_EP01_C01_01']);
  expect(calls[3].body.references).toEqual(['STORYBOARD_EP01_C02_01']);
  expect(calls[3].body.duration).toBe(10);
  expect(calls[3].body.prompt).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:');
  expect(calls[3].body.prompt).toContain('No background music, score, soundtrack');
  await generate('image', 'shot:3', 'STORYBOARD_ID: STORYBOARD_EP02_C01_01\n@CHAR_RENO_01\nCONTINUITY SOURCE: previous storyboard S02 Panel 5\nINHERITED_PHYSICAL_STATE: Reno remains left of the table.');
  expect(calls[4].body.references).toEqual(['CHAR_RENO_01', 'STORYBOARD_EP01_C02_01']);
  expect(calls[4].body.prompt).toContain('Match ONLY its numbered Panel 5 still to this storyboard\'s numbered Panel 1 still');
  await generate('video', 'shot:3', 'STORYBOARD_ID: STORYBOARD_EP02_C01_01\n@CHAR_RENO_01\nINHERITED_PHYSICAL_STATE: Reno remains left of the table.');
  expect(calls[5].body.references).toEqual(['STORYBOARD_EP02_C01_01']);
  expect(calls[5].body.prompt).toContain('WORLD_POSITION_HANDOFF:');
  await generate('image', 'shot:4', 'STORYBOARD_ID: STORYBOARD_EP02_C02_01\n@CHAR_RENO_01\nCONTINUITY SOURCE: previous storyboard S03 Panel 5\nCONTINUITY BREAK: explicit time jump to a new scene.');
  expect(calls[6].body.references).toEqual(['CHAR_RENO_01']);
  config.videoPromptMode = 'ORGANIC';
  const organic = compileOrganicVideoPrompt({ prompt: 'STORYBOARD_ID: STORYBOARD_EP01_C02_01\n@CHAR_RENO_01 turns to the door.\nLINE_ID: L1 | SPEAKER_ID: CHAR_RENO_01 | EXACT_LINE: "Aku pergi."', duration: 10, aspectRatio: '9:16', storyboard: true, referenceIds: ['CHAR_RENO_01'], storyboardId: 'STORYBOARD_EP01_C02_01' });
  expect(organic.valid).toBe(true);
  await generate('video', 'shot:2', organic.prompt);
  expect(calls[7].body.prompt).toContain('OMNI_ONE_PASS_DELIVERY_LOCK_V1:');
  expect(calls[7].body.prompt).toContain('DURATION & FORMAT: 10s');
  expect(calls[7].body.prompt).toContain('No background music, score, soundtrack');
  expect(calls[7].body.prompt).toContain('SINGLE_CAST_INSTANCE:');
  expect(calls[7].body.prompt).toContain('LINE_SPECIFIC_PREACTING:');
});

test('checked Flow masters allow a shot without local master jobs and pass their names to Hanoman', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-hanoman-existing-masters-'));
  const flowDir = join(directory, 'flow');
  mkdirSync(join(flowDir, 'outputs'), { recursive: true });
  writeFileSync(join(flowDir, 'app.py'), '');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const calls: any[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, options?: RequestInit) => {
    if (new URL(String(url)).pathname === '/api/status') return Response.json({ status: 'idle' });
    calls.push(JSON.parse(String(options?.body)));
    writeFileSync(join(flowDir, 'outputs', 'fixture.png'), 'image');
    return Response.json({ success: true, files: ['fixture.png'] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = originalFetch; });
  const media = createMediaRouter({ directory, getSession: id => id === 'fixture' ? { workflow: 'storyboard', engines: { script: 'hermes', image: 'hanoman', video: 'hanoman' }, messages: [{ id: 'assistant', role: 'assistant' }] } : undefined, config: { apiKey: '', baseUrl: '', imageModel: '', videoModel: '', hanoman: { dir: flowDir, url: 'http://127.0.0.1:8000' } } });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  const body = { kind: 'image', targetId: 'shot:2', messageId: 'assistant', aspectRatio: '9:16', prompt: 'STORYBOARD_ID: STORYBOARD_EP01_C02_01\n@CHAR_RENO_01 @CHAR_PAK_DARSO_01 @LOC_OFFICE_ENTRANCE_01 @PROP_BURLAP_SACK_01 @CHAR_ID' };
  const blocked = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify(body) });
  expect(blocked.status).toBe(400);
  expect((await blocked.json() as any).error).toContain('Generate master asset');
  const accepted = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ ...body, manualFlowMasters: true }) });
  expect(accepted.status).toBe(202);
  const { job } = await accepted.json() as any;
  for (let attempt = 0; attempt < 100; attempt++) {
    const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
    const saved = jobs.find((item: any) => item.id === job.id);
    if (saved.status !== 'running') { expect(saved.status).toBe('completed'); break; }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  expect(calls[0].references).toEqual(['CHAR_RENO_01', 'CHAR_PAK_DARSO_01']);
});
