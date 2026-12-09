import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDradoRouter, buildDradoPrompt } from './drado';
import { compactDradoHistory } from './drado-history';

const resources: Array<{ close: () => void; directory: string }> = [];
afterEach(() => { for (const item of resources.splice(0)) { item.close(); rmSync(item.directory, { recursive: true, force: true }); } });
function setup(run: (prompt: string, signal: AbortSignal, cwd: string) => Promise<string> = async () => '## Drado\n\n```text\nNANO BANANA PRO — IMAGE\n```') {
  const directory = mkdtempSync(join(tmpdir(), 'morai-drado-test-'));
  const service = createDradoRouter({ directory, run });
  resources.push({ close: service.close, directory });
  let cookie = '';
  const ensureLogin = async () => {
    if (cookie) return cookie;
    const login = await service.router.request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: Bun.env.DRADO_ADMIN_USERNAME || 'admin', password: Bun.env.DRADO_ADMIN_PASSWORD || 'admin' })
    });
    cookie = login.headers.get('set-cookie')!.split(';')[0];
    return cookie;
  };
  const request = async (path: string, body?: any, method = 'POST') => {
    const authCookie = await ensureLogin();
    const response = await service.router.request(path, body === undefined ? { headers: { Cookie: authCookie } } : { method, headers: { Cookie: authCookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() as any };
  };
  const create = async () => (await request('/sessions', {})).data.session;
  const wait = async (id: string) => {
    for (let n = 0; n < 100; n++) {
      const { data } = await request(`/sessions/${id}`);
      if (data.session.status !== 'running') return data.session;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Job did not finish');
  };
  return { directory, service, request, create, wait, ensureLogin };
}
describe('Drado conversations', () => {
  test('persists complete Markdown and passes full cast/continuity history', async () => {
    const prompts: string[] = [];
    const app = setup(async prompt => { prompts.push(prompt); return '## ASSET NAME FOR FLOW: CHAR_RANIA_01\n### NANO BANANA PRO — CHARACTER MASTER\n```text\nCreate a five-view character master for @CHAR_RANIA_01.\n```\n## S01\n```text\n@CHAR_RANIA_01\nFull prompt\n```'; });
    const session = await app.create();
    expect((await app.request(`/sessions/${session.id}/messages`, { content: 'Ide pertama' })).status).toBe(202);
    let saved = await app.wait(session.id);
    expect(saved.messages[1].content).toContain('```text');
    await app.request(`/sessions/${session.id}/messages`, { content: 'Custom Rania berhijab krem' });
    saved = await app.wait(session.id);
    expect(saved.messages).toHaveLength(4);
    expect(prompts[1]).toContain('Ide pertama');
    expect(prompts[1]).toContain('@CHAR_RANIA_01');
    expect(prompts[1]).toContain('Custom Rania berhijab krem');
    expect(prompts[1]).toContain('PENDING VISUAL CHECK');
    expect(prompts[1]).toContain('wardrobe karakter hanya dirujuk melalui @CHAR_* master visual');
  });
  test('completes missing character, location, and prop masters before saving a storyboard', async () => {
    const ids = ['CHAR_HANA_01', 'CHAR_RANI_01', 'CHAR_ANTO_01', 'LOC_HOTEL_CORRIDOR_307_01', 'PROP_BAG_HANA_01'];
    const calls: string[] = [];
    const app = setup(async prompt => {
      calls.push(prompt);
      if (prompt.startsWith('Lengkapi paket MASTER REFERENCE')) return [...ids, 'LOC_HOTEL_ROOM_307_01'].map(id => {
        const kind = id.startsWith('CHAR_') ? 'CHARACTER' : id.startsWith('LOC_') ? 'LOCATION' : 'PROP';
        return `## ASSET NAME FOR FLOW: ${id}\nStatus: DESIGNED / PENDING VISUAL CHECK\n### NANO BANANA PRO — ${kind} MASTER\n\`\`\`text\nCreate a reusable ${kind.toLowerCase()} master for @${id}.\n\`\`\``;
      }).join('\n\n') + '\n\n## S99 — unsolicited extra shot\n';
      return `## S01 — 00:00–00:10 | 10s | EP01_C01 — Hotel\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n\`\`\`text\n${ids.map(id => `@${id}`).join(' ')}\n\`\`\`\n### OMNI FLASH — VIDEO PROMPT\n\`\`\`text\n${ids.map(id => `@${id}`).join(' ')}\n\`\`\``;
    });
    const session = await app.create();
    await app.request(`/sessions/${session.id}/messages`, { content: 'Storyboard Hana memergoki Anto dan Rani di hotel.', workflow: 'storyboard', storyboardEpisodes: 1 });
    const saved = await app.wait(session.id);
    expect(saved.status).toBe('idle');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('CHAR_HANA_01, CHAR_RANI_01, CHAR_ANTO_01, LOC_HOTEL_CORRIDOR_307_01, PROP_BAG_HANA_01');
    const result = saved.messages.at(-1).content;
    for (const id of [...ids, 'LOC_HOTEL_ROOM_307_01']) expect(result).toContain(`## ASSET NAME FOR FLOW: ${id}`);
    expect(result.indexOf('## ASSET NAME FOR FLOW: CHAR_HANA_01')).toBeLessThan(result.indexOf('## S01'));
    expect(result).not.toContain('## S99');
  });
  test('new storyboard with masters only completes S01 before saving', async () => {
    const calls: string[] = [];
    const app = setup(async prompt => {
      calls.push(prompt);
      if (calls.length === 1) return 'SHOT_COUNT: 1\n## ASSET NAME FOR FLOW: CHAR_ANI_01\nStatus: DESIGNED / PENDING VISUAL CHECK\n### NANO BANANA PRO — CHARACTER MASTER\n```text\nCreate a full five-view adult character master for @CHAR_ANI_01.\n```';
      return '## S01 — 00:00–00:06 | 6s | Reveal\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n```text\n@CHAR_ANI_01 acts across five panels.\n```\n### OMNI FLASH — VIDEO PROMPT\n```text\nDURATION: 6s\n@CHAR_ANI_01 reacts.\n```';
    });
    const session = await app.create();
    await app.request(`/sessions/${session.id}/messages`, { content: 'Buat storyboard baru dengan semua master.', workflow: 'storyboard' });
    const saved = await app.wait(session.id);
    expect(saved.status).toBe('idle');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('hanya SATU shot S01');
    expect(saved.messages.at(-1).content).toContain('## S01');
    expect(saved.messages.at(-1).content).toContain('## ASSET NAME FOR FLOW: CHAR_ANI_01');
  });
  test('does not save a shot when a required master cannot be completed', async () => {
    const app = setup(async () => '## S01 — Hotel\n### NANO BANANA PRO — IMAGE KEYFRAME\n```text\n@CHAR_HANA_01\n```');
    const session = await app.create();
    await app.request(`/sessions/${session.id}/messages`, { content: 'Buat shot Hana di hotel.' });
    const saved = await app.wait(session.id);
    expect(saved.status).toBe('error');
    expect(saved.messages).toHaveLength(1);
    expect(saved.error).toContain('Master reference belum lengkap untuk CHAR_HANA_01');
  });
  test('followup shot binds the character visual master without repeating wardrobe in Nano and Omni copy blocks', async () => {
    let calls = 0;
    const app = setup(async () => ++calls === 1
      ? '## ASSET NAME FOR FLOW: CHAR_RANIA_01\nFACE: angular jaw and black hijab.\nOUTFIT: blue cotton coat.'
      : '## S01 — Opening\n### NANO BANANA PRO — IMAGE KEYFRAME\n```text\n@CHAR_RANIA_01 opens the door.\n```\n### OMNI FLASH — VIDEO PROMPT\n```text\nAnimate the shot.\n```');
    const session = await app.create();
    await app.request(`/sessions/${session.id}/messages`, { content: 'Buat master Rania' });
    await app.wait(session.id);
    await app.request(`/sessions/${session.id}/messages`, { content: 'Lanjutkan shot Rania' });
    const saved = await app.wait(session.id);
    const answer = saved.messages.at(-1).content;
    expect(answer).toContain('## Master reference');
    expect(answer).toContain('| @CHAR_RANIA_01 | Karakter |');
    expect(answer.match(/MASTER_BINDING_MANIFEST_V2:/g)).toHaveLength(2);
    expect(answer.match(/@CHAR_RANIA_01 \| CHARACTER_MASTER_VISUAL_ONLY:/g)).toHaveLength(2);
    expect(answer.match(/SHOT_WARDROBE_MASTER_ONLY_LOCK_V1:/g)).toHaveLength(2);
    expect(answer).not.toContain('blue cotton coat');
  });
  test('rejects invalid input without adding a message', async () => {
    const app = setup(); const session = await app.create();
    for (const content of ['', 'a'.repeat(12001)]) expect((await app.request(`/sessions/${session.id}/messages`, { content })).status).toBe(400);
    expect((await app.request(`/sessions/${session.id}`)).data.session.messages).toHaveLength(0);
    expect((await app.request('/sessions/not-real')).status).toBe(404);
  });
  test('prevents duplicate jobs and cancellation discards late output', async () => {
    const app = setup(async (_prompt, signal) => { await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true })); return 'late output'; });
    const s = await app.create();
    await app.request(`/sessions/${s.id}/messages`, { content: 'Buat drama' });
    expect((await app.request(`/sessions/${s.id}/messages`, { content: 'duplicate' })).status).toBe(409);
    await app.request(`/sessions/${s.id}/cancel`, {});
    const saved = await app.wait(s.id);
    expect(saved.status).toBe('error'); expect(saved.messages).toHaveLength(1);
    expect(saved.error).toContain('dihentikan');
  });
  test('retry keeps the same user message and recovers from runner failure', async () => {
    let attempts = 0;
    const app = setup(async () => { if (++attempts === 1) throw new Error('Provider unavailable'); return 'Selesai'; });
    const s = await app.create();
    await app.request(`/sessions/${s.id}/messages`, { content: 'Buat karakter' }); await app.wait(s.id);
    expect((await app.request(`/sessions/${s.id}/messages`, { retry: true })).status).toBe(202);
    const saved = await app.wait(s.id);
    expect(saved.messages).toHaveLength(2); expect(saved.status).toBe('idle'); expect(saved.error).toBeUndefined();
    expect((await app.request(`/sessions/${s.id}/messages`, { retry: true })).status).toBe(400);
  });
  test('rename and list survive reopening storage', async () => {
    const app = setup(); const s = await app.create();
    await app.request(`/sessions/${s.id}`, { title: 'Rania di hotel' }, 'PATCH');
    app.service.close(); resources[0].close = () => {};
    const reopened = createDradoRouter({ directory: app.directory, run: async () => '' }); resources[0].close = reopened.close;
    const cookie = await app.ensureLogin();
    const data = await (await reopened.router.request('/sessions', { headers: { Cookie: cookie } })).json() as any;
    expect(data.sessions[0].title).toBe('Rania di hotel');
    expect(data.sessions[0].messages).toBeUndefined();
  });
  test('context uses JSON data boundaries for arbitrary user text', () => {
    const prompt = buildDradoPrompt({ id: 'test', title: 'test', status: 'idle', createdAt: '', updatedAt: '', messages: [{ id: '1', role: 'user', content: '`$(example)`\nUSER: custom', createdAt: '' }] });
    expect(prompt).toContain('bila semua aset masih DESIGNED, jangan menyebut identitas, mata, kulit, lokasi, atau baseline sebagai approved');
    expect(prompt).toContain('`$(example)`\\nUSER: custom');
  });
  test('embeds visual direction in normal and storyboard production prompts', () => {
    const base = { id: 'test', title: 'test', status: 'idle' as const, createdAt: '', updatedAt: '', messages: [] };
    for (const workflow of ['default', 'storyboard'] as const) {
      const prompt = buildDradoPrompt({ ...base, workflow });
      expect(prompt).toContain('Semua prompt shot Nano Banana Pro dan Omni Flash harus menetapkan output native 9:16 vertikal penuh.');
      expect(prompt).toContain('Master yang sudah disetujui adalah sumber identitas, wardrobe, set, dan properti.');
      expect(prompt).toContain('MASTER BINDING PER SHOT');
      expect(prompt).toContain('LAPISAN PENYUTRADARAAN VISUAL DRADO');
      expect(prompt).toContain('VISUAL BIBLE');
      expect(prompt).toContain('VISUAL INTENT');
      expect(prompt).toContain('VISUAL TONE WARNA UNTUK OMNI FLASH');
      expect(prompt).toContain('COLOR & TONE');
      expect(prompt).toContain('AUDIENCE FEELING');
      expect(prompt).toContain('STORY CHANGE');
      expect(prompt).toContain('CAMERA & LIGHT REASON');
      expect(prompt).toContain('HERO FRAME');
      expect(prompt).toContain('HANDOFF');
      expect(prompt).toContain('PRE-OUTPUT VISUAL PURPOSE GATE');
      expect(prompt).toContain('LAPISAN PENYUTRADARAAN DIALOG DRADO');
      expect(prompt).toContain('## Arah dialog');
      expect(prompt).toContain('PRE-OUTPUT DIALOGUE GATE');
      expect(prompt).toContain('PRE-ACTING PADA BEAT PENTING');
      expect(prompt).toContain('KAUSALITAS EMOSI OMNI FLASH (wajib pada setiap giliran bicara');
      expect(prompt).toContain('KEBERSIHAN VIDEO DAN KONTINUITAS OMNI FLASH');
      expect(prompt).toContain('Jangan menambah backsound');
      expect(prompt).toContain('termasuk shot pertama episode berikutnya');
      expect(prompt).toContain('PLAYFUL ACTING');
      expect(prompt).toContain('KUNCI GILIRAN BICARA');
      expect(prompt).toContain('ATURAN MASTER KARAKTER LIMA VIEW');
      expect(prompt).toContain('ARAH TRANSISI ANTAR-SHOT DRADO');
      expect(prompt).toContain('TRANSITION BRIDGE');
      expect(prompt).toContain('QA TRANSISI:');
      expect(prompt).toContain('Jika dua tokoh bisa bertukar kalimat');
      expect(prompt).toContain('Bila user memberi kalimat persis');
      if (workflow === 'storyboard') expect(prompt).toContain('VISUAL TONE WARNA LIMA STILL');
    }
  });
  test('compact history retains older master definitions and explicit decisions', () => {
    const messages = [
      { role: 'user' as const, content: 'Rancang Rania' },
      { role: 'assistant' as const, content: '## ASSET NAME FOR FLOW: CHAR_RANIA_01\nFACE: wajah oval, hijab krem.\nSTATUS: DESIGNED' },
      { role: 'user' as const, content: 'Saya setujui master Rania, kunci hijab krem.' },
      ...Array.from({ length: 8 }, (_, index) => ({ role: 'assistant' as const, content: `## S${index + 1}\n${'shot '.repeat(12000)}` })),
      { role: 'user' as const, content: 'Lanjutkan shot terakhir 🎬' },
    ];
    const compact = compactDradoHistory(messages, 100000);
    const parsed = JSON.parse(compact);
    expect(Buffer.byteLength(compact)).toBeLessThanOrEqual(100000);
    expect(parsed.masterDefinitions[0].content).toContain('hijab krem');
    expect(parsed.projectDecisions).toContain('Saya setujui master Rania, kunci hijab krem.');
    expect(parsed.recentMessages.at(-1).content).toBe('Lanjutkan shot terakhir 🎬');
  });
  test('compact history carries the project visual bible into later shot prompts', () => {
    const compact = compactDradoHistory([
      { role: 'assistant', content: '## VISUAL BIBLE\nDomain: live-action. Palette: indigo and amber. Light: one window at camera left.\n## S01\n' + 'x'.repeat(100000) },
      { role: 'assistant', content: 'y'.repeat(100000) },
      { role: 'user', content: 'Buat S02' },
    ], 100000);
    const parsed = JSON.parse(compact);
    expect(parsed.visualBible).toContain('Palette: indigo and amber');
    expect(parsed.visualBible).not.toContain('## S01');
  });
  test('compact history keeps the entire latest user request', () => {
    const latest = '🎬'.repeat(12000);
    const compact = compactDradoHistory([
      { role: 'assistant', content: 'x'.repeat(200000) },
      { role: 'user', content: latest },
    ], 170000);
    expect(Buffer.byteLength(compact)).toBeLessThanOrEqual(170000);
    expect(JSON.parse(compact).recentMessages.at(-1).content).toBe(latest);
  });
  test('compact history recognizes COPY START master blocks', () => {
    const compact = compactDradoHistory([
      { role: 'assistant', content: '===== COPY START: CHAR_RANIA_01 MASTER =====\nASSET NAME FOR FLOW: CHAR_RANIA_01\nFACE: wajah oval, hijab krem.\n===== COPY END =====\n\n## S01\n' + 'x'.repeat(100000) },
      { role: 'assistant', content: 'y'.repeat(100000) },
      { role: 'user', content: 'Lanjutkan' },
    ], 100000);
    const parsed = JSON.parse(compact);
    expect(parsed.masterDefinitions[0].id).toBe('CHAR_RANIA_01');
    expect(parsed.masterDefinitions[0].content).toContain('hijab krem');
    expect(parsed.masterDefinitions[0].content).not.toContain('x'.repeat(1000));
  });
  test('continues a full project with bounded context and preserves stored history', async () => {
    const prompts: string[] = [];
    let calls = 0;
    const app = setup(async prompt => {
      prompts.push(prompt);
      calls++;
      return calls === 1
        ? `## ASSET NAME FOR FLOW: CHAR_RANIA_01\nFACE: wajah oval, hijab krem.\nSTATUS: DESIGNED\n\n${'x'.repeat(100000)}`
        : calls === 2 ? `## S01 — 00:00–00:10\n${'y'.repeat(105000)}` : 'Lanjutan cerita';
    });
    const s = await app.create();
    await app.request(`/sessions/${s.id}/messages`, { content: 'Buat master Rania' }); await app.wait(s.id);
    await app.request(`/sessions/${s.id}/messages`, { content: 'Setujui master Rania' }); await app.wait(s.id);
    await app.request(`/sessions/${s.id}/messages`, { content: 'Lanjutkan shot berikutnya' });
    const saved = await app.wait(s.id);
    expect(saved.status).toBe('idle');
    expect(saved.messages).toHaveLength(6);
    expect(saved.messages[1].content).toContain('x'.repeat(100000));
    expect(saved.messages[3].content).toContain('y'.repeat(105000));
    expect(Buffer.byteLength(prompts[2])).toBeLessThan(180000);
    expect(prompts[2]).toContain('riwayat_dipadatkan');
    expect(prompts[2]).toContain('CHAR_RANIA_01');
    expect(prompts[2]).toContain('Setujui master Rania');
    expect(prompts[2]).toContain('Lanjutkan shot berikutnya');
    const response = await app.request(`/sessions/${s.id}/messages`, { content: 'a'.repeat(12001) });
    expect(response.status).toBe(400);
    expect((await app.request(`/sessions/${s.id}`)).data.session.messages).toHaveLength(6);
  });
  test('recovers interrupted jobs on restart without discarding history', async () => {
    const app = setup(); const s = await app.create();
    const { Database } = await import('bun:sqlite');
    const db = new Database(join(app.directory, 'sessions.sqlite'));
    db.query('UPDATE sessions SET data = ? WHERE id = ?').run(JSON.stringify({ ...s, status: 'running', messages: [{ id: '1', role: 'user', content: 'Continue', createdAt: '' }] }), s.id); db.close();
    app.service.close(); resources[0].close = () => {};
    const reopened = createDradoRouter({ directory: app.directory, run: async () => '' }); resources[0].close = reopened.close;
    const cookie = await app.ensureLogin();
    const data = await (await reopened.router.request(`/sessions/${s.id}`, { headers: { Cookie: cookie } })).json() as any;
    expect(data.session.status).toBe('error'); expect(data.session.messages).toHaveLength(1);
  });
  test('rejects generation when Hermes is unavailable', async () => {
    const app = setup(); app.service.close(); resources[0].close = () => {};
    const service = createDradoRouter({ directory: app.directory, run: async () => 'should not run', ready: async () => false }); resources[0].close = service.close;
    const login = await service.router.request('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const s = (await (await service.router.request('/sessions', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' })).json() as any).session;
    expect((await service.router.request(`/sessions/${s.id}/messages`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'test' }) })).status).toBe(503);
  });
  test('rejects cross-site requests to the local agent and allows the local UI', async () => {
    const app = setup();
    const cookie = await app.ensureLogin();
    expect((await app.service.router.request('/sessions', { headers: { Origin: 'https://untrusted.example', Cookie: cookie } })).status).toBe(403);
    expect((await app.service.router.request('/sessions', { headers: { Origin: 'http://127.0.0.1:5173', Cookie: cookie } })).status).toBe(200);
  });
});
