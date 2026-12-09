import { expect, test } from 'bun:test';
import { completeShotPackage, missingPlannedShots } from './drado-shot-package';

const shot = (number: number) => `## S${String(number).padStart(2, '0')} — 00:00–00:06 | 6s | Scene\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n\`\`\`text\nPANEL 1: action.\n\`\`\`\n### OMNI FLASH — VIDEO PROMPT\n\`\`\`text\nDURATION: 6s\nAction continues.\n\`\`\``;

test('declared package is completed in the same request before saving', async () => {
  const initial = `SHOT_COUNT: 3\nTOTAL_DURATION: 18s\n${shot(1)}`;
  let calls = 0;
  const result = await completeShotPackage(initial, async () => { calls++; return `${shot(2)}\n\n${shot(3)}`; }, new AbortController().signal, '.');
  expect(calls).toBe(1);
  expect(missingPlannedShots(result)).toEqual([]);
  expect(result.match(/^## S\d+/gm)).toHaveLength(3);
});

test('an incomplete declared package keeps its usable shots and reports what remains', async () => {
  const initial = `SHOT_COUNT: 2\n${shot(1)}`;
  const result = await completeShotPackage(initial, async () => 'Saya akan lanjut nanti.', new AbortController().signal, '.');
  expect(result).toContain('DURATION: 6s');
  expect(result).toContain('Shot yang masih perlu dilengkapi: S02');
});

test('a missing middle shot is inserted before later shots', async () => {
  const initial = `SHOT_COUNT: 3\n${shot(1)}\n\n${shot(3)}`;
  const result = await completeShotPackage(initial, async () => shot(2), new AbortController().signal, '.');
  expect([...result.matchAll(/^## S0*(\d+)/gm)].map(match => Number(match[1]))).toEqual([1, 2, 3]);
});

test('a new project with masters only can obtain S01 in a focused continuation', async () => {
  const initial = 'SHOT_COUNT: 1\n## ASSET NAME FOR FLOW: CHAR_ANI_01\n### NANO BANANA PRO — CHARACTER MASTER\n```text\nFull master prompt.\n```';
  let request = '';
  const result = await completeShotPackage(initial, async prompt => {
    request = prompt;
    return '## SHOT 01 — 00:00–00:06 | 6s | Reveal\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n~~~text\nFive panels.\n~~~\n### OMNI FLASH — 6s VIDEO PROMPT\n~~~text\nDURATION: 6s\nReveal.\n~~~';
  }, new AbortController().signal, '.', { latestMessage: 'Buat storyboard baru dengan master lengkap.' });
  expect(request).toContain('hanya SATU shot S01');
  expect(result).toContain('## SHOT 01');
  expect(missingPlannedShots(result)).toEqual([]);
});
