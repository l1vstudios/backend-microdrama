import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { createDradoRouter } from './drado';
import { compileOrganicOmniAnswer } from './drado-organic-response';

const source = `SHOT_WARDROBE_MASTER_ONLY_LOCK_V1:
WARDROBE_SOURCE: Use only the approved @CHAR_RINA_01 master image.

OMNI_MASTER_REFERENCE_LOCK_V1:
MASTER_AUTHORITY: Keep every approved master unchanged.

MODE: one 10s vertical live-action video.
REFERENCES: @STORYBOARD_EP01_C01_01, @CHAR_RINA_01, @CHAR_RENO_01, @LOC_HOTEL_LOBBY_01, @PROP_PHONE_RENO_01.
SCENE-SPECIFIC CAMERA COVERAGE: OTS over Reno toward Rina, then matched reverse OTS after her line. Hold the Rina-Reno axis.
PROP_OWNER: CHAR_RENO_01 right hand holds PROP_PHONE_RENO_01.
0-2s: Rina sees Reno and tightens her jaw.
2-4s: She draws a quiet breath before speaking.
LINE_ID: S01_L01 | SPEAKER_ID: CHAR_RINA_01 | VOICE_ID: VOICE_RINA_01 | EXACT_LINE: "Kamu sengaja?"
4-10s: Reno watches her silently, then lowers his gaze.
END_STATE: CHAR_RINA_01 faces Reno; CHAR_RENO_01 holds PROP_PHONE_RENO_01 in his right hand.`;

test('Omniroute raw answer becomes a copyable organic shot without changing the director source', () => {
  const result = compileOrganicOmniAnswer(source, 'storyboard');
  expect(result.directorSource).toBe(source);
  expect(result.content).toContain('## S01 — 00:00–00:10 | 10s | Omni Flash');
  expect(result.content).toContain('### OMNI FLASH — VIDEO PROMPT');
  expect(result.content).toContain('STORYBOARD_EP01_C01_01');
  expect(result.content).toContain('exact wardrobe');
  expect(result.content).toContain('PROP_OWNER: CHAR_RENO_01 right hand holds PROP_PHONE_RENO_01');
  expect(result.content).toContain('EXACT_LINE: "Kamu sengaja?"');
  expect(result.content).toContain('OTS over Reno toward Rina, then matched reverse OTS');
  expect(result.content).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
  expect(result.content).not.toContain('0-2s:');
});

test('only Omni code fences are compacted in a multi-section answer', () => {
  const answer = `## S01 — 00:00–00:10 | 10s | Scene\n\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n\n\`\`\`text\nPANEL 1: Rina sees Reno.\n\`\`\`\n\n### OMNI FLASH — VIDEO PROMPT\n\n\`\`\`text\n${source}\n\`\`\``;
  const result = compileOrganicOmniAnswer(answer, 'storyboard');
  expect(result.directorSource).toBe(answer);
  expect(result.content).toContain('PANEL 1: Rina sees Reno.');
  expect(result.content).toContain('CONTINUOUS PERFORMANCE:');
  expect(result.content).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
  expect(compileOrganicOmniAnswer(result.content, 'storyboard')).toEqual({ content: result.content });
});

test('storyboard Omni heading with duration before VIDEO PROMPT is compacted', () => {
  const answer = `## S01 — 00:00–00:10 | 10s | Hotel lobby\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n\`\`\`text\nSTORYBOARD_ID: STORYBOARD_EP01_C01_01\nPANEL 1: Rina sees Reno.\n\`\`\`\n### OMNI FLASH — 10s VIDEO PROMPT\n\`\`\`text\n${source}\n\`\`\``;
  const result = compileOrganicOmniAnswer(answer, 'default');
  expect(result.directorSource).toBe(answer);
  expect(result.content).toContain('PANEL 1: Rina sees Reno.');
  expect(result.content).toContain('CONTINUOUS PERFORMANCE:');
  expect(result.content).toContain('EXACT_LINE: "Kamu sengaja?"');
  expect(result.content).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
});

test('ORGANIC Omniroute reply is saved compactly, original remains in project history, and editing replaces it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-organic-omniroute-'));
  const prompts: string[] = [];
  const service = createDradoRouter({
    directory,
    run: async () => '',
    omniroute: { model: 'fixture', ready: async () => true, run: async prompt => { prompts.push(prompt); return source; } },
    media: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'image', videoModel: 'omni', videoPromptMode: 'ORGANIC' },
  });
  try {
    const login = await service.router.request('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const request = (path: string, method = 'GET', body?: unknown) => service.router.request(path, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const created = await (await request('/sessions', 'POST', { title: 'Organic Omniroute', engines: { script: 'omniroute', image: 'gemini', video: 'gemini' } })).json() as any;
    const path = `/sessions/${created.session.id}`;
    async function send(content: string) {
      expect((await request(`${path}/messages`, 'POST', { content, workflow: 'storyboard' })).status).toBe(202);
      for (let i = 0; i < 100; i++) {
        const current = (await (await request(path)).json() as any).session;
        if (current.status === 'idle') return current;
        if (current.status === 'error') throw new Error(current.error);
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      throw new Error('Omniroute fixture timed out');
    }
    const first = await send('Buat shot pertama.');
    const answer = first.messages[1];
    expect(answer.content).toContain('CONTINUOUS PERFORMANCE:');
    expect(answer.content).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
    expect(answer.directorSource).toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
    expect(answer.directorSource).toContain('EXACT_LINE: "Kamu sengaja?"');
    await send('Lanjutkan adegan.');
    expect(prompts[1]).toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
    const edit = await request(`${path}/messages/${answer.id}`, 'PATCH', { content: 'Versi edit pengguna.', expectedContent: answer.content });
    expect(edit.status).toBe(200);
    const edited = (await edit.json() as any).message;
    expect(edited.content).toBe('Versi edit pengguna.');
    expect(edited.directorSource).toBeUndefined();
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('enabling ORGANIC compacts an older saved Omniroute reply on restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-organic-upgrade-'));
  const options = {
    directory,
    run: async () => '',
    omniroute: { model: 'fixture', ready: async () => true, run: async () => source },
    media: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'image', videoModel: 'omni', videoPromptMode: 'LEGACY' as 'LEGACY' | 'ORGANIC' },
  };
  let service = createDradoRouter(options);
  try {
    const login = await service.router.request('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const request = (path: string, method = 'GET', body?: unknown) => service.router.request(path, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const created = await (await request('/sessions', 'POST', { title: 'Old output', engines: { script: 'omniroute', image: 'gemini', video: 'gemini' } })).json() as any;
    const path = `/sessions/${created.session.id}`;
    await request(`${path}/messages`, 'POST', { content: 'Buat storyboard.', workflow: 'storyboard' });
    let old: any;
    for (let i = 0; i < 100; i++) {
      old = (await (await request(path)).json() as any).session;
      if (old.status === 'idle') break;
      if (old.status === 'error') throw new Error(old.error);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    expect(old.messages[1].content).toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
    service.close();
    options.media.videoPromptMode = 'ORGANIC';
    service = createDradoRouter(options);
    const upgraded = (await (await service.router.request(path, { headers: { Cookie: cookie } })).json() as any).session.messages[1];
    expect(upgraded.content).toContain('CONTINUOUS PERFORMANCE:');
    expect(upgraded.content).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
    expect(upgraded.directorSource).toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('old storyboard request with Hanoman target is repaired and its Omni block compacted', () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-storyboard-repair-'));
  const db = new Database(join(directory, 'sessions.sqlite'), { create: true });
  const session = {
    id: crypto.randomUUID(), title: 'Pacarku ternyata anak konglomerat', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), status: 'idle', workflow: 'default',
    engines: { script: 'omniroute', image: 'omniroute', video: 'hanoman' },
    messages: [
      { id: crypto.randomUUID(), role: 'user', content: 'Buat storyboard microdrama berjudul pacarku ternyata anak konglomerat', createdAt: new Date().toISOString() },
      { id: crypto.randomUUID(), role: 'assistant', engine: 'omniroute', content: `## S01 — 00:00–00:10 | 10s | Hotel lobby\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n\`\`\`text\nSTORYBOARD_ID: STORYBOARD_EP01_C01_01\n\`\`\`\n### OMNI FLASH — 10s VIDEO PROMPT\n\`\`\`text\n${source}\n\`\`\``, createdAt: new Date().toISOString() },
    ],
  };
  db.run('CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  db.query('INSERT INTO sessions (id, data) VALUES (?, ?)').run(session.id, JSON.stringify(session));
  db.close();
  const service = createDradoRouter({ directory, run: async () => '', media: { apiKey: 'fixture', baseUrl: 'https://fixture.invalid', imageModel: 'image', videoModel: 'omni', videoPromptMode: 'ORGANIC' } });
  try {
    const reopened = new Database(join(directory, 'sessions.sqlite'), { readonly: true });
    const saved = JSON.parse((reopened.query('SELECT data FROM sessions WHERE id = ?').get(session.id) as any).data);
    reopened.close();
    expect(saved.workflow).toBe('storyboard');
    expect(saved.storyboardEpisodes).toBe(1);
    expect(saved.messages[1].content).toContain('CONTINUOUS PERFORMANCE:');
    expect(saved.messages[1].content).not.toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
    expect(saved.messages[1].directorSource).toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('first explicit storyboard request selects storyboard workflow even when the UI sends default', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-storyboard-intent-'));
  const service = createDradoRouter({ directory, run: async () => 'Storyboard ready.' });
  try {
    const login = await service.router.request('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const request = (path: string, body?: unknown) => service.router.request(path, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const created = await (await request('/sessions', { workflow: 'default' })).json() as any;
    const path = `/sessions/${created.session.id}`;
    expect((await request(`${path}/messages`, { content: 'Buat storyboard microdrama berjudul pacarku ternyata anak konglomerat', workflow: 'default' })).status).toBe(202);
    const saved = (await (await request(path)).json() as any).session;
    expect(saved.workflow).toBe('storyboard');
    expect(saved.storyboardEpisodes).toBe(1);
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
