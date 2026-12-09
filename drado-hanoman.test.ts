import { describe, expect, test } from 'bun:test';
import { validEngines, defaultEngines } from './drado-engines';
import { isHanomanAvailable } from './drado-hanoman';
import { createDradoRouter } from './drado';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('Hanoman engine integration', () => {
  test('validEngines accepts image and video with hanoman', () => {
    expect(validEngines({ script: 'hermes', image: 'hanoman' })).toBe(true);
    expect(validEngines({ script: 'hermes', image: 'hanoman', video: 'hanoman' })).toBe(true);
    expect(validEngines({ script: 'gemini', image: 'gemini', video: 'gemini' })).toBe(true);
    expect(validEngines({ script: 'hermes', image: 'invalid' })).toBe(false);
    expect(validEngines({ script: 'hermes', image: 'hanoman', video: 'invalid' })).toBe(false);
  });

  test('isHanomanAvailable detects gflowautomation files', async () => {
    const available = await isHanomanAvailable({
      dir: '/Users/brainsoft/kerjaan/python/gflowautomation',
      url: 'http://127.0.0.1:8000',
    });
    expect(available).toBe(true);
  });

  test('/engines lists Hanoman in image and video catalog', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'drado-hanoman-test-'));
    try {
      const service = createDradoRouter({
        directory: dir,
        skillPath: join(dir, 'SKILL.md'),
        run: async () => ({ content: 'test', skills: [] }),
        media: {
          apiKey: 'test-key',
          baseUrl: 'http://test',
          imageModel: 'gemini-3-pro-image',
          videoModel: 'gemini-omni-1.1-flash',
          hanoman: {
            dir: '/Users/brainsoft/kerjaan/python/gflowautomation',
            url: 'http://127.0.0.1:8000',
          },
        },
      });

      const loginRes = await service.router.request('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin' }),
      });
      const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

      const res = await service.router.request('/engines', { headers: { Cookie: cookie } });
      const data = await res.json() as any;
      expect(data.ok).toBe(true);

      const hanomanImage = data.image.find((e: any) => e.id === 'hanoman');
      expect(hanomanImage).toBeDefined();
      expect(hanomanImage.label).toContain('Hanoman');
      expect(hanomanImage.model).toBe('Nano Banana 2.1');
      expect(hanomanImage.available).toBe(true);

      const hanomanVideo = data.video.find((e: any) => e.id === 'hanoman');
      expect(hanomanVideo).toBeDefined();
      expect(hanomanVideo.label).toContain('Hanoman');
      expect(hanomanVideo.model).toBe('Veo 2');
      expect(hanomanVideo.available).toBe(true);

      service.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('session creation and update preserves hanoman engines', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'drado-hanoman-session-'));
    try {
      const service = createDradoRouter({
        directory: dir,
        skillPath: join(dir, 'SKILL.md'),
        run: async () => ({ content: 'test', skills: [] }),
      });

      // Login first
      const loginRes = await service.router.request('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin' }),
      });
      const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

      // Create session with Hanoman
      const createRes = await service.router.request('/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          title: 'Hanoman Project',
          engines: { script: 'hermes', image: 'hanoman', video: 'hanoman' },
        }),
      });
      const createData = await createRes.json() as any;
      expect(createData.ok).toBe(true);
      expect(createData.session.engines.image).toBe('hanoman');
      expect(createData.session.engines.video).toBe('hanoman');

      // Patch session to update engines
      const patchRes = await service.router.request(`/sessions/${createData.session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          engines: { script: 'gemini', image: 'hanoman', video: 'gemini' },
        }),
      });
      const patchData = await patchRes.json() as any;
      expect(patchData.ok).toBe(true);
      expect(patchData.session.engines.script).toBe('gemini');
      expect(patchData.session.engines.image).toBe('hanoman');
      expect(patchData.session.engines.video).toBe('gemini');

      service.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
