import { expect, test } from 'bun:test';
import { compileMinimaxFirstFramePrompt } from './drado-minimax-prompt';
import { repairMinimaxSavedMessage, repairMinimaxVideoBody } from './drado-minimax-legacy';
import { plannedMinimaxShotSeconds } from './drado-shot-duration';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDradoRouter } from './drado';

test('repairs a saved H3 video prompt while preserving its exact line and the adjacent image prompt', () => {
  const source = `## S01 — 00:00–00:06 | 6s | Konflik
### CLEAN START FRAME — NANO BANANA PRO
\`\`\`text
The original image prompt remains.
\`\`\`
### MINIMAX H3 — VIDEO PROMPT
\`\`\`text
MINIMAX_H3_VIDEO_LOCK_V2:
Every line needs SPEAKER_ID: CHAR_* and EXACT_LINE: "...".
REFERENCES: @CHAR_RENDI_01, @CHAR_BAGAS_01, @LOC_OFFICE_01.
SCENE: Rendi faces Bagas across the desk.
LINE_ID: S01_L01. SPEAKER: CHAR_RENDI_01. EXACT_LINE: "Pak, tunggu."
TIMELINE:
0.0–0.3s: Rendi looks at Bagas.
0.3–4.0s: Rendi speaks LINE_ID S01_L01: "Pak, tunggu."
4.0–6.0s: Bagas frowns.
\`\`\`
===== COPY END: S01 MINIMAX H3 VIDEO =====`;
  const repaired = repairMinimaxSavedMessage(source);
  expect(repaired).toContain('The original image prompt remains.');
  expect(repaired).toContain('## S01 — 00:00–00:06 | 6s | Konflik');
  expect(repaired).toContain('DURATION: 2s');
  expect(repaired).toContain('EXACT_LINE: "Pak, tunggu."');
  expect(repaired.match(/Pak, tunggu\./g)).toHaveLength(1);
  expect(repaired).toContain('DELIVERY: Native Indonesian speaker, natural everyday Jakarta pronunciation');
  expect(repaired).not.toContain('MINIMAX_H3_VIDEO_LOCK_V2');
  expect(repairMinimaxSavedMessage(repaired)).toBe(repaired);
  const body = /### MINIMAX H3 — VIDEO PROMPT\n```text\n([\s\S]*?)\n```/.exec(repaired)![1];
  expect(plannedMinimaxShotSeconds(body, source, 'shot:1')).toBe(2);
  expect(compileMinimaxFirstFramePrompt(body, 2)).toContain('<d>[Indonesian] Pak, tunggu.</d>');
});

test('repairs mixed smart quotes and does not turn a lock example into dialogue', () => {
  const body = `MINIMAX_H3_VIDEO_LOCK_V2:
Each line has SPEAKER_ID: CHAR_* and EXACT_LINE: "...".
REFERENCES: @CHAR_RENDI_01, @CHAR_BAGAS_01.
TIMELINE:
0.0–0.5s: Rendi leans forward.
0.5–3.0s: Rendi speaks.
3.0–4.0s: Bagas reacts.
LINE_ID: S1_L1. SPEAKER: CHAR_RENDI_01. EXACT_LINE: "Saya janji minggu ini—”`;
  const repaired = repairMinimaxVideoBody(body);
  expect(repaired).toContain('EXACT_LINE: "Saya janji minggu ini—"');
  expect(repaired).not.toContain('EXACT_LINE: "..."');
  expect(repaired).toContain('REACTION: Bagas reacts.');
});

test('a previously repaired prompt removes shouting directions without changing dialogue', () => {
  const body = `DURATION: 6s
CAST: CHAR_BAGAS_01, CHAR_RENDI_01.
SCENE: Bagas shouts with furious arrogant delivery and accurate lip sync: Rendi eyes blinking rapidly.
PRE_ACTING: Bagas abruptly stands, Rendi flinches.
ACTION_BEATS: 4
LINE_ID: L1 | 0.3-4.2s | SPEAKER_ID: CHAR_BAGAS_01 | EXACT_LINE: "Alasan! Tiga bulan nol unit!"
REACTION: Bagas glares at Rendi.
DELIVERY: Normal conversational Indonesian pace; restrained natural pitch, clear lip sync, no stretched syllables or dead air.`;
  const revised = repairMinimaxVideoBody(body);
  expect(revised).not.toMatch(/shouts|furious arrogant delivery/i);
  expect(revised).toContain('Bagas holds a tense jaw and intense gaze');
  expect(revised).toContain('Rendi eyes remain steady');
  expect(revised).not.toContain('blinking rapidly');
  expect(revised).toContain('EXACT_LINE: "Alasan! Tiga bulan nol unit!"');
  expect(revised).toContain('ADDRESSEE_ID: CHAR_RENDI_01');
  expect(repairMinimaxVideoBody(revised)).toBe(revised);
  const outgoing = compileMinimaxFirstFramePrompt(revised, 6);
  expect(outgoing).not.toMatch(/shouts|furious arrogant delivery/i);
  expect(outgoing).toContain('<d>[Indonesian] Alasan. Tiga bulan nol unit.</d>');
  expect(outgoing).toContain('Bagas looks at Rendi through the line');
});

test('existing saved prompts are repaired with a rollback copy when the backend opens', () => {
  const directory = mkdtempSync(join(tmpdir(), 'drado-h3-repair-'));
  const path = join(directory, 'sessions.sqlite');
  const original = '## S01 — 00:00–00:06 | 6s | Konflik\n### MINIMAX H3 — VIDEO PROMPT\n```text\nREFERENCES: @CHAR_RENDI_01, @CHAR_BAGAS_01.\nSCENE: Rendi faces Bagas.\nSPEAKER_ID: CHAR_RENDI_01 | EXACT_LINE: "Pak, tunggu."\nTIMELINE: 0-2s Rendi looks up. 2-6s Bagas reacts.\n```';
  const seed = new Database(path);
  seed.run('CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  seed.query('INSERT INTO sessions (id, data) VALUES (?, ?)').run('project', JSON.stringify({ id: 'project', title: 'Fixture', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', status: 'idle', messages: [{ id: 'message', role: 'assistant', content: original, createdAt: '2026-01-01T00:00:00Z' }] }));
  seed.close();
  const service = createDradoRouter({ directory, run: async () => '' });
  try {
    const db = new Database(path, { readonly: true });
    const saved = JSON.parse((db.query('SELECT data FROM sessions WHERE id = ?').get('project') as { data: string }).data);
    const backup = db.query('SELECT original_content FROM prompt_repair_backups WHERE session_id = ? AND message_id = ?').get('project', 'message') as { original_content: string };
  expect(saved.messages[0].content).toContain('DELIVERY: Native Indonesian speaker,');
    expect(saved.messages[0].content).toContain('DURATION: 2s');
    expect(backup.original_content).toBe(original);
    db.close();
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
