import { expect, test } from 'bun:test';
import { plannedMinimaxShotSeconds, plannedShotSeconds, validateTimedDialogue } from './drado-shot-duration';

test('the selected shot heading sets media duration when the copied prompt omits it', () => {
  const source = '## S01 — 00:00–00:04 | 4s | A\n### OMNI FLASH — VIDEO PROMPT\n```text\nA acts.\n```\n## S02 — 00:04–00:10 | 6s | B\n### OMNI FLASH — VIDEO PROMPT\n```text\nB reacts.\n```';
  expect(plannedShotSeconds('B reacts.', source, 'shot:2')).toBe(6);
  expect(plannedShotSeconds('DURATION: 4s\nA acts.', source, 'shot:1')).toBe(4);
  expect(() => plannedShotSeconds('DURATION: 10s\nB reacts.', source, 'shot:2')).toThrow('Durasi heading shot dan prompt video tidak sama');
});

test('a timed line must finish inside its shot at a readable pace', () => {
  expect(() => validateTimedDialogue('LINE_ID: L1 | 1-3s | SPEAKER_ID: CHAR_A_01 | EXACT_LINE: "Aku sudah pulang."', 4)).not.toThrow();
  expect(() => validateTimedDialogue('LINE_ID: L1 | 3-5s | SPEAKER_ID: CHAR_A_01 | EXACT_LINE: "Aku pulang."', 4)).toThrow('Jendela dialog melewati durasi');
  expect(() => validateTimedDialogue('LINE_ID: L1 | 1-2s | SPEAKER_ID: CHAR_A_01 | EXACT_LINE: "Aku sudah lama menunggu kamu di depan rumah itu."', 4)).toThrow('Dialog terlalu padat');
  expect(() => validateTimedDialogue('LINE_ID: L2 | 1-3s | SPEAKER_ID: CHAR_A_01 | EXACT_LINE: "Aku sudah lama menunggu kamu di sini."', 4)).toThrow('Dialog terlalu padat');
});

test('MiniMax uses the declared prompt duration and estimates only when it is absent', () => {
  const source = '## S01 — 00:00–00:06 | 6s | Argument';
  expect(plannedMinimaxShotSeconds('DURATION: 6s\nACTION: Harto turns.\nSPEAKER_ID: CHAR_HARTO_01 | EXACT_LINE: "Jangan buang itu."', source, 'shot:1')).toBe(6);
  expect(plannedMinimaxShotSeconds('DURATION: 6s\nACTION_BEATS:\n0.0–2.0s: Sari looks at Hendra.\n2.0–4.2s: Sari speaks.\n4.2–6.0s: Hendra reacts.\nLINE_ID: L1 | SPEAKER_ID: CHAR_SARI_01 | EXACT_LINE: "Suami aku kan nginep di rumah temannya."', '', 'shot:3')).toBe(6);
  expect(plannedMinimaxShotSeconds('ACTION: Harto blinks.', source, 'shot:1')).toBe(6);
  expect(plannedMinimaxShotSeconds('ACTION: Harto blinks.', '', 'shot:1')).toBe(2);
  expect(plannedMinimaxShotSeconds('ACTION: Harto stands, turns toward the door, reaches for the handle.', '', 'shot:1')).toBe(4);
  expect(plannedMinimaxShotSeconds('Harto stands, turns toward the door, reaches for the handle.', '', 'shot:1')).toBe(4);
  expect(plannedMinimaxShotSeconds('ACTION: Harto looks at Hendra.\nSPEAKER_ID: CHAR_HARTO_01 | EXACT_LINE: "Saya benar benar kecewa sama kamu."', '', 'shot:1')).toBe(4);
  expect(() => plannedMinimaxShotSeconds('DURATION: 4s\nTIMELINE: 2-6s Harto reacts.', '', 'shot:1')).toThrow('melebihi DURATION 4s');
  expect(() => plannedMinimaxShotSeconds('DURATION: 2s\nSPEAKER_ID: CHAR_HARTO_01 | EXACT_LINE: "Saya benar benar kecewa sama kamu."', '', 'shot:1')).toThrow('terlalu panjang');
  expect(() => plannedMinimaxShotSeconds('DURATION: 5s\nACTION: Harto blinks.', '', 'shot:1')).toThrow('Durasi shot harus');
});
