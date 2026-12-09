import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createMediaRouter } from './drado-media';
import type { MediaConfig } from './drado-media';
import { compileOrganicVideoPrompt } from './drado-organic-video';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

test('ORGANIC reaches Omni request while saved shot and attached master remain authoritative', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-organic-media-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC9sAAAAASUVORK5CYII=';
  const requests: any[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    requests.push(body);
    return String(url).endsWith('/interactions')
      ? Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', data: 'AAAA', mime_type: 'video/mp4' }] }] })
      : Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
  }) as typeof fetch;
  cleanups.push(() => { globalThis.fetch = originalFetch; });
  const config: MediaConfig = { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'gemini-image', videoModel: 'gemini-omni', videoPromptMode: 'ORGANIC' };
  const media = createMediaRouter({
    directory,
    getSession: id => id === 'fixture' ? { engines: { script: 'hermes', image: 'gemini', video: 'gemini' }, messages: [{ id: 'assistant', role: 'assistant' }] } : undefined,
    config,
  });
  cleanups.push(media.close);
  const app = new Hono().route('/sessions/:id/media', media.router);
  async function create(kind: 'image' | 'video', targetId: string, prompt: string, assetId?: string) {
    const response = await app.request('/sessions/fixture/media', { method: 'POST', body: JSON.stringify({ kind, messageId: 'assistant', targetId, prompt, assetId, aspectRatio: '9:16' }) });
    if (response.status !== 202) throw new Error(`Media fixture HTTP ${response.status}: ${await response.text()}`);
    expect(response.status).toBe(202);
    const { job } = await response.json() as any;
    for (let attempt = 0; attempt < 100; attempt++) {
      const { jobs } = await (await app.request('/sessions/fixture/media')).json() as any;
      const saved = jobs.find((item: any) => item.id === job.id);
      if (saved.status !== 'running') { expect(saved.status).toBe('completed'); return saved; }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Media fixture timed out');
  }
  await create('image', 'asset:CHAR_MAYA_01:master', 'CHAR_MAYA_01 wears a red silk blouse.', 'CHAR_MAYA_01');
  await create('image', 'asset:LOC_KAFE_01:master', 'LOC_KAFE_01 has a fixed table against the north wall.', 'LOC_KAFE_01');
  await create('image', 'asset:PROP_SURAT_01:master', 'PROP_SURAT_01 is one folded paper letter.', 'PROP_SURAT_01');
  const imagePrompt = '@CHAR_MAYA_01 at the table in @LOC_KAFE_01 with @PROP_SURAT_01.';
  await create('image', 'shot:1', imagePrompt);
  const approved = 'DURATION: 4s\nCAMERA_POSITION: tripod eye-level view from south of table.\nSTART_STATE: CHAR_MAYA_01 stands east of table; PROP_SURAT_01 lies on the tabletop.\n@CHAR_MAYA_01 lowers her eyes.\n0-1s: She draws a trembling breath.\n1-2s: Maya reaches for @PROP_SURAT_01 with her right hand.\nPROP_OWNER: CHAR_MAYA_01 right hand holds PROP_SURAT_01.\nLINE_ID: L1 | 2-4s | SPEAKER_ID: CHAR_MAYA_01 | EXACT_LINE: "Aku pulang."\nEND_STATE: CHAR_MAYA_01 stands east of table, holding PROP_SURAT_01 in her right hand.';
  const previewResponse = await app.request('/sessions/fixture/media/prompt-preview', { method: 'POST', body: JSON.stringify({ messageId: 'assistant', targetId: 'shot:1', prompt: approved, imagePrompt, seconds: 4, aspectRatio: '9:16' }) });
  expect(previewResponse.status).toBe(200);
  const preview = await previewResponse.json() as any;
  expect(preview.mode).toBe('ORGANIC');
  expect(preview.valid).toBe(true);
  const saved = await create('video', 'shot:1', approved);
  const sent = requests.at(-1).input[1].text as string;
  expect(sent).toBe(preview.prompt);
  expect(saved.warning).toBeUndefined();
  expect(sent).toContain('@CHAR_MAYA_01');
  expect(sent).toContain('@LOC_KAFE_01');
  expect(sent).toContain('@PROP_SURAT_01');
  expect(sent).toContain('exact wardrobe');
  expect(sent).toContain('EXACT_LINE: "Aku pulang."');
  expect(sent).toContain('CAMERA_POSITION: fixed viewpoint eye-level view from south of table.');
  expect(sent).not.toContain('tripod');
  expect(sent).not.toContain('FINAL FRAME CONTENT:');
  expect(sent).toContain('START_STATE: CHAR_MAYA_01 stands east of table');
  expect(sent).toContain('END_STATE: CHAR_MAYA_01 stands east of table');
  expect(sent).toContain('PROP_OWNER: CHAR_MAYA_01 right hand holds PROP_SURAT_01.');
  expect(sent).toContain('4s, 9:16');
  expect(sent).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1');
  expect(sent).toContain('SINGLE_CAST_INSTANCE:');
  expect(sent).toContain('No background music, score, soundtrack');
  expect(sent).not.toContain('CANONICAL GENERATED MASTER SPECIFICATIONS');
  expect(requests.at(-1).input[0].data).toBe(png);
  const alreadyOrganic = compileOrganicVideoPrompt({ prompt: approved, duration: 4, aspectRatio: '9:16', storyboard: false, referenceIds: ['CHAR_MAYA_01', 'LOC_KAFE_01', 'PROP_SURAT_01'] });
  expect(alreadyOrganic.valid).toBe(true);
  await create('video', 'shot:1', alreadyOrganic.prompt);
  expect(requests.at(-1).input[1].text).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1');
  expect(requests.at(-1).input[1].text).toContain('DURATION & FORMAT: 4s');
  expect(requests.at(-1).input[1].text).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
  expect(requests.at(-1).input[1].text).toContain('OMNI_ONE_PASS_DELIVERY_LOCK_V1');
  const fallback = await create('video', 'shot:1', '@CHAR_MAYA_01 looks up without a declared duration.');
  expect(fallback.warning).toContain('ORGANIC compilation failed validation');
  expect(requests.at(-1).input[1].text).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1');
  config.videoPromptMode = 'LEGACY';
  await create('video', 'shot:1', approved);
  const legacy = requests.at(-1).input[1].text as string;
  expect(legacy).toContain('OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1');
  expect(legacy).toContain('OMNI_SPEAKER_TURN_LOCK_V1');
  expect(legacy).toContain('CHAR_MAYA_01');
  expect(legacy).toContain('EXACT_LINE: "Aku pulang."');
  expect(legacy.length).toBeGreaterThan(sent.length);
  if (Bun.env.DRADO_CAPTURE_PROMPTS === '1') console.log('DRADO_OUTGOING_PROMPTS=' + JSON.stringify({ legacy, organic: sent }));
});
