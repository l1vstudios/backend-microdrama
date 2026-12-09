import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDradoRouter } from './drado';
import { createDradoSettings } from './drado-settings';
import {
  validEngines,
  resolveOmnirouteChatUrl,
  resolveOmnirouteImagesUrl,
  omnirouteScriptRunner,
  generateOmnirouteImage,
} from './drado-engines';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'drado-omniroute-test-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('Omniroute integration', () => {
  test('validEngines recognises omniroute for script and image', () => {
    expect(validEngines({ script: 'omniroute', image: 'omniroute' })).toBe(true);
    expect(validEngines({ script: 'omniroute', image: 'gemini' })).toBe(true);
    expect(validEngines({ script: 'hermes', image: 'omniroute' })).toBe(true);
    expect(validEngines({ script: 'unknown', image: 'omniroute' })).toBe(false);
  });

  test('resolveOmnirouteChatUrl resolves endpoint paths cleanly', () => {
    expect(resolveOmnirouteChatUrl('http://192.168.1.4:20128')).toBe('http://192.168.1.4:20128/v1/chat/completions');
    expect(resolveOmnirouteChatUrl('http://192.168.1.4:20128/')).toBe('http://192.168.1.4:20128/v1/chat/completions');
    expect(resolveOmnirouteChatUrl('http://192.168.1.4:20128/v1')).toBe('http://192.168.1.4:20128/v1/chat/completions');
    expect(resolveOmnirouteChatUrl('http://192.168.1.4:20128/v1/chat/completions')).toBe('http://192.168.1.4:20128/v1/chat/completions');
  });

  test('resolveOmnirouteImagesUrl resolves endpoint paths cleanly', () => {
    expect(resolveOmnirouteImagesUrl('http://192.168.1.4:20128')).toBe('http://192.168.1.4:20128/v1/images/generations');
    expect(resolveOmnirouteImagesUrl('http://192.168.1.4:20128/v1')).toBe('http://192.168.1.4:20128/v1/images/generations');
  });

  test('omnirouteScriptRunner sends Bearer token, system instruction, and user prompt', async () => {
    const dir = tempDir();
    const skillPath = join(dir, 'SKILL.md');
    writeFileSync(skillPath, '# DRADO OMNIROUTE SKILL FIXTURE');
    mkdirSync(join(dir, 'references'));
    writeFileSync(join(dir, 'references/universal-cinematic-directing.md'), '# UNIVERSAL CINEMATIC FIXTURE');

    let receivedAuth = '';
    let receivedBody: any = null;

    const server = Bun.serve({
      port: 0,
      fetch: async request => {
        receivedAuth = request.headers.get('authorization') || '';
        receivedBody = await request.json();
        return Response.json({
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: '## S01 — 00:00–00:06 | 6s | Hasil Omniroute\n```text\nPrompt Omniroute\n```',
              },
            },
          ],
        });
      },
    });
    cleanups.push(() => server.stop(true));

    const runner = omnirouteScriptRunner({
      apiKey: 'sk-test-token-123',
      baseUrl: server.url.toString(),
      model: 'DRADO-COMBO',
      skillPath,
      timeoutMs: 5000,
    });

    const result = await runner('Halo Omniroute', new AbortController().signal, dir, { lighting: 'drama' });
    expect(receivedAuth).toBe('Bearer sk-test-token-123');
    expect(receivedBody?.model).toBe('DRADO-COMBO');
    expect(receivedBody?.messages).toHaveLength(2);
    expect(receivedBody?.messages[0].role).toBe('system');
    expect(receivedBody?.messages[0].content).toContain('# DRADO OMNIROUTE SKILL FIXTURE');
    expect(receivedBody?.messages[0].content).toContain('# UNIVERSAL CINEMATIC FIXTURE');
    expect(receivedBody?.messages[1].role).toBe('user');
    expect(receivedBody?.messages[1].content).toBe('Halo Omniroute');
    expect(typeof result).toBe('object');
    if (typeof result !== 'string') {
      expect(result.content).toContain('Hasil Omniroute');
      expect(result.skills).toContain('drado-agent');
    }
  });

  test('omnirouteScriptRunner reports the upstream reason for a failed combo', async () => {
    const dir = tempDir();
    const skillPath = join(dir, 'SKILL.md');
    writeFileSync(skillPath, '# DRADO FIXTURE');
    mkdirSync(join(dir, 'references'));
    writeFileSync(join(dir, 'references/universal-cinematic-directing.md'), '# DIRECTOR FIXTURE');
    const server = Bun.serve({ port: 0, fetch: () => Response.json({
      error: { code: 'ALL_TARGETS_SKIPPED', message: 'Service temporarily unavailable: all targets were skipped by pre-dispatch filters' },
    }, { status: 503 }) });
    cleanups.push(() => server.stop(true));
    const runner = omnirouteScriptRunner({ apiKey: 'test', baseUrl: server.url.toString(), model: 'free-stack', skillPath, timeoutMs: 5000 });

    await expect(runner('Halo', new AbortController().signal, dir)).rejects.toThrow(
      'Omniroute script gagal (HTTP 503, model free-stack) [ALL_TARGETS_SKIPPED]: Service temporarily unavailable: all targets were skipped by pre-dispatch filters'
    );
  });

  test('omniroute script request includes selected original Super Director files', async () => {
    const dir = tempDir();
    const skillPath = join(dir, 'SKILL.md');
    writeFileSync(skillPath, '# DRADO FIXTURE');
    mkdirSync(join(dir, 'references'));
    writeFileSync(join(dir, 'references/universal-cinematic-directing.md'), '# DIRECTOR FIXTURE');
    writeFileSync(join(dir, 'references/storyboard-t2v-workflow.md'), '# STORYBOARD FIXTURE');
    let system = '';
    const server = Bun.serve({ port: 0, fetch: async request => {
      const body = await request.json() as any;
      system = body.messages[0].content;
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Done' } }] });
    } });
    cleanups.push(() => server.stop(true));
    const root = join(import.meta.dir, '..', 'morai', 'skills', 'super-director');
    const runner = omnirouteScriptRunner({ apiKey: '', baseUrl: server.url.toString(), model: 'test', skillPath, superDirectorRoot: root, timeoutMs: 5000 });
    const result = await runner('Buat storyboard drama keluarga', new AbortController().signal, dir, { workflow: 'storyboard', latestMessage: 'Buat storyboard drama keluarga' });
    expect(system).toContain('SUPER DIRECTOR SOURCE: skills/cinema-director/SKILL.md');
    expect(system).toContain('PRIORITAS TRANSISI HALUS');
    expect(system).toContain('SCREEN PROJECTION GATE SEBELUM OMNI');
    expect(system).toContain('PRIORITAS TERTINGGI STORYBOARD IMAGE UNTUK FLOW');
    expect(system).toContain('gambar master karakter yang benar-benar terpasang menjadi sumber tunggal wajah, profil, tubuh, wardrobe dan aksesori');
    expect(system).toContain('SUPER DIRECTOR SOURCE: skills/ang-lee-emotional-realism/SKILL.md');
    expect(system).toContain('SUPER DIRECTOR SOURCE: skills/cinema-director/references/29_调度图圣经_文字版站位灯位机位图.md');
    expect(typeof result !== 'string' && result.skills).toContain('super-director/ang-lee-emotional-realism');
    const horror = await runner('Buat storyboard horror', new AbortController().signal, dir, { lighting: 'horror', workflow: 'storyboard', latestMessage: 'Buat storyboard horror' });
    expect(system).toContain('HORROR SOURCE: skills/hitchcock-suspense/SKILL.md');
    expect(typeof horror !== 'string' && horror.skills).toContain('drado/hitchcock-suspense');
  });

  test('generateOmnirouteImage sends payload and returns base64 image data', async () => {
    let receivedAuth = '';
    let receivedBody: any = null;

    const server = Bun.serve({
      port: 0,
      fetch: async request => {
        receivedAuth = request.headers.get('authorization') || '';
        receivedBody = await request.json();
        return Response.json({
          created: 1234567890,
          data: [{ b64_json: 'aW1hZ2UtYnl0ZXM=' }],
        });
      },
    });
    cleanups.push(() => server.stop(true));

    const result = await generateOmnirouteImage(
      {
        apiKey: 'sk-omni-test',
        baseUrl: server.url.toString(),
        model: 'DRADO-COMBO',
      },
      {
        prompt: 'test prompt',
        aspectRatio: '9:16',
      },
      new AbortController().signal
    );

    expect(receivedAuth).toBe('Bearer sk-omni-test');
    expect(receivedBody?.model).toBe('DRADO-COMBO');
    expect(receivedBody?.prompt).toBe('test prompt');
    expect(receivedBody?.aspect_ratio).toBe('9:16');
    expect(receivedBody?.size).toBe('1024x1792');
    expect(receivedBody?.n).toBe(1);
    expect(result.data).toBe('aW1hZ2UtYnl0ZXM=');
    expect(result.mimeType).toBe('image/jpeg');
  });

  test('createDradoRouter lists Omniroute in catalog and routes script messages to omniroute runner', async () => {
    const dir = tempDir();
    let runnerCalled = false;
    let receivedSkills: string[] | undefined;
    let receivedPrompt = '';
    const omnirouteRunner = async (prompt: string, _signal: AbortSignal, _cwd: string, context?: { superDirectorSkills?: string[] }) => {
      runnerCalled = true;
      receivedPrompt = prompt;
      receivedSkills = context?.superDirectorSkills;
      return { content: `Omniroute answered: ${prompt.slice(0, 30)}`, skills: ['drado-agent'] };
    };

    const service = createDradoRouter({
      directory: dir,
      run: async () => 'Hermes fallback',
      omniroute: {
        model: 'DRADO-COMBO',
        ready: async () => true,
        run: omnirouteRunner,
      },
      media: {
        apiKey: 'key',
        baseUrl: 'http://gemini.mock',
        imageModel: 'gemini-img',
        videoModel: 'gemini-vid',
        omniroute: {
          apiKey: 'omni-key',
          baseUrl: 'http://omniroute.mock',
          model: 'DRADO-COMBO',
        },
      },
    });
    cleanups.push(service.close);

    const loginRes = await service.router.request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

    // Check /engines
    const enginesRes = await service.router.request('/engines', { headers: { Cookie: cookie } });
    const enginesData = (await enginesRes.json()) as any;
    expect(enginesData.ok).toBe(true);
    expect(enginesData.script.some((e: any) => e.id === 'omniroute' && e.available)).toBe(true);
    expect(enginesData.image.some((e: any) => e.id === 'omniroute' && e.available)).toBe(true);

    // Create session with Omniroute
    const createRes = await service.router.request('/sessions', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Omniroute Project',
        engines: { script: 'omniroute', image: 'omniroute' },
        superDirectorSkills: ['wong-jing-commercial-hooks'],
      }),
    });
    const session = ((await createRes.json()) as any).session;
    expect(session.engines.script).toBe('omniroute');
    expect(session.engines.image).toBe('omniroute');
    expect(session.superDirectorSkills).toEqual(['wong-jing-commercial-hooks']);

    const fiveSkills = ['ang-lee-emotional-realism', 'peter-pau-cinematography', 'johnnie-to-staging', 'wong-kar-wai-emotion', 'zhou-xingchi-director'];
    const patchRes = await service.router.request(`/sessions/${session.id}`, {
      method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ superDirectorSkills: fiveSkills }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as any).session.superDirectorSkills).toEqual(fiveSkills);

    const tooManyRes = await service.router.request(`/sessions/${session.id}`, {
      method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ superDirectorSkills: [...fiveSkills, 'tsui-hark-fantasy-action'] }),
    });
    expect(tooManyRes.status).toBe(400);

    // Send message
    const msgRes = await service.router.request(`/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Ide cerita detektif' }),
    });
    expect(msgRes.status).toBe(202);

    // Wait for response
    for (let i = 0; i < 50; i++) {
      const checkRes = await service.router.request(`/sessions/${session.id}`, { headers: { Cookie: cookie } });
      const current = ((await checkRes.json()) as any).session;
      if (current.status !== 'running') {
        expect(current.status).toBe('idle');
        expect(current.messages).toHaveLength(2);
        expect(current.messages[1].role).toBe('assistant');
        expect(current.messages[1].engine).toBe('omniroute');
        expect(runnerCalled).toBe(true);
        expect(receivedPrompt).toContain('KEBERSIHAN VIDEO DAN KONTINUITAS OMNI FLASH');
        expect(receivedPrompt).toContain('Jangan menambah backsound');
        expect(receivedSkills).toEqual(fiveSkills);
        break;
      }
      await new Promise(r => setTimeout(r, 10));
    }
  });

  test('drado-settings stores and retrieves OmniRoute config in SQLite database', () => {
    const dir = tempDir();
    const settings = createDradoSettings(dir, {
      baseUrl: 'http://default.env:1234',
      apiKey: 'sk-default-key',
      model: 'DEFAULT-MODEL',
    });
    cleanups.push(settings.close);

    // Initial state: uses env defaults
    const initial = settings.getOmnirouteConfig();
    expect(initial.baseUrl).toBe('http://default.env:1234');
    expect(initial.apiKey).toBe('sk-default-key');
    expect(initial.model).toBe('DEFAULT-MODEL');
    expect(initial.source).toBe('env');

    // Save to DB
    const updated = settings.setOmnirouteConfig({
      baseUrl: 'http://192.168.1.100:9999',
      apiKey: 'sk-custom-db-key',
      model: 'CUSTOM-MODEL',
      imageModel: 'antigravity/gemini-3.1-flash-image',
    });
    expect(updated.baseUrl).toBe('http://192.168.1.100:9999');
    expect(updated.apiKey).toBe('sk-custom-db-key');
    expect(updated.model).toBe('CUSTOM-MODEL');
    expect(updated.imageModel).toBe('antigravity/gemini-3.1-flash-image');
    expect(updated.source).toBe('db');
    expect(updated.updatedAt).toBeDefined();

    // Reopen DB to verify persistence across instances
    const settings2 = createDradoSettings(dir, {
      baseUrl: 'http://default.env:1234',
      apiKey: 'sk-default-key',
      model: 'DEFAULT-MODEL',
    });
    cleanups.push(settings2.close);

    const reloaded = settings2.getOmnirouteConfig();
    expect(reloaded.baseUrl).toBe('http://192.168.1.100:9999');
    expect(reloaded.apiKey).toBe('sk-custom-db-key');
    expect(reloaded.model).toBe('CUSTOM-MODEL');
    expect(reloaded.imageModel).toBe('antigravity/gemini-3.1-flash-image');
    expect(reloaded.source).toBe('db');

    // Reset to defaults
    const reset = settings2.resetOmnirouteConfig();
    expect(reset.baseUrl).toBe('http://default.env:1234');
    expect(reset.apiKey).toBe('sk-default-key');
    expect(reset.source).toBe('env');
  });

  test('OmniRoute config endpoints: GET, PUT, and test endpoint', async () => {
    const dir = tempDir();
    const service = createDradoRouter({
      directory: dir,
      run: async () => 'Hermes fallback',
      omnirouteDefaults: {
        baseUrl: 'http://default-env.test',
        apiKey: 'sk-default-key',
        model: 'DEFAULT-COMBO',
      },
    });
    cleanups.push(service.close);

    const loginRes = await service.router.request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

    // GET /config/omniroute
    const getRes = await service.router.request('/config/omniroute', {
      headers: { Cookie: cookie },
    });
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as any;
    expect(getData.ok).toBe(true);
    expect(getData.config.baseUrl).toBe('http://default-env.test');
    expect(getData.config.source).toBe('env');

    // PUT /config/omniroute with invalid URL format
    const putInvalidRes = await service.router.request('/config/omniroute', {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'invalid-url-without-protocol' }),
    });
    expect(putInvalidRes.status).toBe(400);

    // PUT /config/omniroute with valid values
    const putRes = await service.router.request('/config/omniroute', {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'http://custom-db-url.test:8000',
        apiKey: 'sk-custom-db-key-999',
        model: 'MY-COMBO-MODEL',
        imageModel: 'antigravity/gemini-3.1-flash-image',
      }),
    });
    expect(putRes.status).toBe(200);
    const putData = (await putRes.json()) as any;
    expect(putData.ok).toBe(true);
    expect(putData.config.baseUrl).toBe('http://custom-db-url.test:8000');
    expect(putData.config.apiKey).toBe('sk-custom-db-key-999');
    expect(putData.config.model).toBe('MY-COMBO-MODEL');
    expect(putData.config.imageModel).toBe('antigravity/gemini-3.1-flash-image');
    expect(putData.config.source).toBe('db');

    // Test connection endpoint against a mock server
    let mockAuth = '';
    const mockOmni = Bun.serve({
      port: 0,
      fetch: req => {
        mockAuth = req.headers.get('authorization') || '';
        return Response.json({ object: 'list', data: [{ id: 'model-1' }, { id: 'antigravity/gemini-3.1-flash-image', type: 'image' }] });
      },
    });
    cleanups.push(() => mockOmni.stop(true));

    const testRes = await service.router.request('/config/omniroute/test', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: mockOmni.url.toString(),
        apiKey: 'sk-test-token-live',
      }),
    });
    expect(testRes.status).toBe(200);
    const testData = (await testRes.json()) as any;
    expect(testData.ok).toBe(true);
    expect(testData.modelsFound).toBe(2);
    expect(mockAuth).toBe('Bearer sk-test-token-live');

    // GET /config/omniroute/models
    const modelsRes = await service.router.request(`/config/omniroute/models?baseUrl=${encodeURIComponent(mockOmni.url.toString())}&apiKey=sk-test-token-live`, {
      headers: { Cookie: cookie },
    });
    expect(modelsRes.status).toBe(200);
    const modelsData = (await modelsRes.json()) as any;
    expect(modelsData.ok).toBe(true);
    expect(modelsData.imageModels.some((m: any) => m.id === 'antigravity/gemini-3.1-flash-image')).toBe(true);
  });
});
