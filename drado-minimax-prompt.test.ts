import { expect, test } from 'bun:test';
import { compileMinimaxFirstFramePrompt, compileMinimaxVideoPrompt, minimaxShotMasterIds, minimaxVisibleCharacterIds, normalizeMinimaxVocalAction } from './drado-minimax-prompt';

test('MiniMax action cleanup keeps prohibitions while removing positive rapid-blink cues', () => {
  expect(normalizeMinimaxVocalAction('No rapid blinking. Avoid shouting. Rendi eyes blinking rapidly.')).toBe('No rapid blinking. Avoid shouting. Rendi eyes remain steady.');
});

test('H3 lock header without a blank line keeps the following shot action and dialogue', () => {
  const source = 'MINIMAX_H3_VIDEO_LOCK_V2:\nDURATION: 6s\nCAST: CHAR_SARI_01, CHAR_HENDRA_01.\nSCENE: Sari looks directly at Hendra.\nPRE_ACTING: Sari takes a brief breath.\nACTION_BEATS:\n0.0–2.0s: Sari leans toward Hendra.\n2.0–4.2s: Sari speaks while Hendra listens.\nLINE_ID: L1 | SPEAKER_ID: CHAR_SARI_01 | ADDRESSEE_ID: CHAR_HENDRA_01 | EXACT_LINE: "Suami aku kan nginep di rumah temannya."';
  const prompt = compileMinimaxFirstFramePrompt(source, 6);
  expect(prompt).toContain('Sari takes a brief breath');
  expect(prompt).toContain('Sari leans toward Hendra');
  expect(prompt).toContain('<d>[Indonesian] Suami aku kan nginep di rumah temannya.</d>');
  expect(prompt).not.toContain('MINIMAX_H3_VIDEO_LOCK');
});

test('H3 lock paragraph without a blank line ends at the first production field', () => {
  const source = 'MINIMAX_H3_VIDEO_LOCK_V2:\nChoose duration from speech and action.\nKeep the exact clean first frame.\nSCENE: CHAR_SARI_01 turns to CHAR_HENDRA_01.\nSPEAKER_ID: CHAR_SARI_01 | EXACT_LINE: "Dengar dulu."';
  const prompt = compileMinimaxFirstFramePrompt(source, 4);
  expect(prompt).toContain('Sari turns to Hendra');
  expect(prompt).not.toContain('Choose duration');
});

test('H3 ignores a malformed scene metadata line and keeps physical timeline action', () => {
  const source = 'MINIMAX_H3_VIDEO_LOCK_V2:\nDURATION: 6s\nCAST: CHAR_SARI_01, CHAR_HENDRA_01.\nSCENE: SPEAKER_ID: CHAR_SARI_01 | ADDRESSEE_ID: CHAR_HENDRA_01 | EXACT_LINE: Delivery: calm and natural.\nPRE_ACTING: Opening frame holds for 0.5s; Sari takes a calm breath before speaking.\nACTION_BEATS:\n0.0–2.0s: Sari maintains eye contact with Hendra.\n2.0–4.2s: Sari says her line.\nLINE_ID: L1 | SPEAKER_ID: CHAR_SARI_01 | ADDRESSEE_ID: CHAR_HENDRA_01 | EXACT_LINE: "Dengar dulu."';
  const prompt = compileMinimaxFirstFramePrompt(source, 6);
  expect(prompt).toContain('Sari takes a calm breath before speaking');
  expect(prompt).toContain('Sari maintains eye contact with Hendra');
  expect(prompt).not.toContain('EXACT_LINE: Delivery');
});

test('a valid H3 dialogue without an action line gets a restrained pre-acting beat', () => {
  const prompt = compileMinimaxFirstFramePrompt('CAST: CHAR_SARI_01, CHAR_HENDRA_01.\nLINE_ID: L1 | SPEAKER_ID: CHAR_SARI_01 | ADDRESSEE_ID: CHAR_HENDRA_01 | EXACT_LINE: "Dengar dulu."', 4);
  expect(prompt).toContain('Sari takes a brief natural breath before speaking');
  expect(prompt).toContain('<d>[Indonesian] Dengar dulu.</d>');
});

test('first-frame H3 prompt follows the uploaded composition, pre-acting and one speaker without sheet IDs', () => {
  const source = 'SCENE: @CHAR_KAKEK_HARTO_01 confronts @CHAR_HENDRA_STAFF_01 outside @LOC_KANTOR_EXT_01.\nOTS_COVERAGE: Hendra shoulder in foreground, Harto face sharp, same eyeline.\nPRE_ACTING: Harto notices the bottle, inhales, jaw tightens.\nLINE_ID: L1 | SPEAKER_ID: CHAR_KAKEK_HARTO_01 | EXACT_LINE: "Jangan buang itu."';
  const prompt = compileMinimaxFirstFramePrompt(source, 6);
  expect(prompt).toContain('<Picture 1> is the opening frame of [Shot 1].');
  expect(prompt).toContain('Begin in the medium or medium-close composition of <Picture 1>');
  expect(prompt).toContain('fully_preserved - opening composition, blocking, environment, wardrobe and lighting');
  expect(prompt).toContain('Subtle handheld sway and short motivated tracking follow the actors');
  expect(prompt).not.toContain('Hendra shoulder in foreground');
  expect(prompt).toContain('Harto notices the bottle, inhales');
  expect(prompt).toContain('Kakek Harto (S1) looks at the listener and says exactly once <d>[Indonesian] Jangan buang itu.</d>');
  expect(prompt).toContain('Kakek Harto looks at Hendra Staff through the line');
  expect(prompt).toContain('Natural ambience');
  expect(prompt.length).toBeLessThan(1800);
  expect(prompt).not.toMatch(/CHAR_|LOC_|PROP_|storyboard/i);
});

test('H3 attaches only visible CAST characters and assigns face masters after the clean frame', () => {
  const source = 'CAST: CHAR_SARI_01, CHAR_HENDRA_01.\nSCENE: CHAR_SARI_01 faces CHAR_HENDRA_01; CHAR_BAGAS_01 is mentioned offscreen.\nSPEAKER_ID: CHAR_SARI_01 | EXACT_LINE: "Dengar dulu."';
  expect(minimaxVisibleCharacterIds(source)).toEqual(['CHAR_SARI_01', 'CHAR_HENDRA_01']);
  const prompt = compileMinimaxFirstFramePrompt(source, 4, minimaxVisibleCharacterIds(source));
  expect(prompt).toContain('<Picture 1> is the opening frame of [Shot 1].');
  expect(prompt).toContain('<Subject 1> is Sari from <Picture 2>.');
  expect(prompt).toContain('<Subject 2> is Hendra from <Picture 3>.');
  expect(prompt).toContain('<Subject 1>: fully_preserved - facial identity and hair from <Picture 2>');
  expect(prompt).not.toContain('<Picture 4>');
});

test('H3 without a clean frame maps uploaded character masters from Picture 1', () => {
  const source = 'CAST: CHAR_SARI_01, CHAR_HENDRA_01.\nSCENE: Sari turns to Hendra.\nSPEAKER_ID: CHAR_SARI_01 | EXACT_LINE: "Dengar dulu."';
  const prompt = compileMinimaxFirstFramePrompt(source, 4, ['CHAR_SARI_01', 'CHAR_HENDRA_01'], false);
  expect(prompt).toContain('<Subject 1> is Sari from <Picture 1>.');
  expect(prompt).toContain('<Subject 2> is Hendra from <Picture 2>.');
  expect(prompt).toContain('Compose an eye-level medium or medium-close shot');
  expect(prompt).toContain('<d>[Indonesian] Dengar dulu.</d>');
  expect(prompt).not.toMatch(/clean first frame|Match <Picture 1> in every frame|faces, scene, wardrobe and composition/i);
  expect(() => compileMinimaxFirstFramePrompt('CAST: CHAR_SARI_01.\nSCENE: Sari faces Hendra.\nSPEAKER_ID: CHAR_HENDRA_01 | EXACT_LINE: "Dengar dulu."', 4, ['CHAR_SARI_01'], false)).toThrow('SPEAKER_ID');
});

test('selected H3 duration removes stale text-to-video timing from an older prompt', () => {
  const prompt = compileMinimaxFirstFramePrompt('TEXT-TO-VIDEO MODE, 10 seconds, vertical 9:16.\nSCENE: CHAR_KAKEK_HARTO_01 looks toward CHAR_HENDRA_STAFF_01.\nTIMELINE: 0-2s Harto inhales. 2-10s Hendra reacts.\nSPEAKER_ID: CHAR_KAKEK_HARTO_01 | EXACT_LINE: "Pergi."', 6);
  expect(prompt).toContain('6s vertical photorealistic Indonesian drama.');
  expect(prompt).not.toMatch(/TEXT-TO-VIDEO MODE|10 seconds|2-10s/i);
  expect(prompt).toContain('Harto inhales');
});

test('H3 payload forces medium framing, natural articulation and a fixed cast', () => {
  const prompt = compileMinimaxFirstFramePrompt('SCENE: Wide shot of CHAR_KAKEK_HARTO_01 facing CHAR_HENDRA_STAFF_01.\nCAMERA: Pull back to an aerial wide view.\nPRE_ACTING: Harto exhales and raises his eyes.\nSPEAKER_ID: CHAR_KAKEK_HARTO_01 | EXACT_LINE: "Jangan pergi."', 4);
  expect(prompt).toContain('Begin in the medium or medium-close composition of <Picture 1>');
  expect(prompt).not.toContain('Wide shot of');
  expect(prompt).not.toContain('Pull back to an aerial wide view');
  expect(prompt).toContain('Precise lip sync');
  expect(prompt).toContain('cinematic practical lighting');
  expect(prompt).toContain('no morphing or duplicate people or props');
  expect(prompt).toContain('subtitles, captions or visible text');
});

test('H3 scene text cannot turn a normal spoken line into a shout', () => {
  const prompt = compileMinimaxFirstFramePrompt('CAST: CHAR_BAGAS_01, CHAR_RENDI_01.\nSCENE: Bagas shouts with furious delivery: Rendi flinches.\nSPEAKER_ID: CHAR_BAGAS_01 | EXACT_LINE: "Alasan!"', 2);
  expect(prompt).not.toMatch(/shouts|furious delivery/i);
  expect(prompt).toContain('holds a tense jaw and intense gaze');
  expect(prompt).toContain('<d>[Indonesian] Alasan.</d>');
  expect(prompt).toContain('Bagas looks at Rendi through the line');
});

test('H3 removes rapid-blink directions and keeps Indonesian dialogue words intact', () => {
  const prompt = compileMinimaxFirstFramePrompt('CAST: CHAR_BAGAS_01, CHAR_RENDI_01.\nSCENE: Bagas faces Rendi; Rendi eyes blinking rapidly under pressure.\nSPEAKER_ID: CHAR_BAGAS_01 | ADDRESSEE_ID: CHAR_RENDI_01 | EXACT_LINE: "Kamu pikir perusahaan ini yayasan amal?"', 6);
  expect(prompt).toContain('eyes remain steady');
  expect(prompt).not.toMatch(/eyes blinking rapidly|blinks rapidly/i);
  expect(prompt).toContain('<d>[Indonesian] Kamu pikir perusahaan ini yayasan amal?</d>');
  expect(prompt).toContain('natural Jakarta pronunciation, clear vowels and consonants');
  expect(prompt).toContain('Read each word as written without changing vowels. Pronounce yayasan in three syllables: ya-ya-san.');
  expect(prompt).toContain('Steady eyes; no rapid flutter');
});

test('a two-second edit places short Indonesian speech before the GPU trim point', () => {
  const prompt = compileMinimaxFirstFramePrompt('ACTION: CHAR_HARTO_01 turns to CHAR_HENDRA_01.\nSPEAKER_ID: CHAR_HARTO_01 | EXACT_LINE: "Jangan buang itu."', 2);
  expect(prompt).toContain('4s vertical photorealistic Indonesian drama.');
  expect(prompt).toContain('Finish all speech and action by 2.0s');
  expect(prompt).toMatch(/Speech 0\.2-1\.3s/);
  expect(prompt).toContain('natural Jakarta pronunciation, clear vowels and consonants');
  expect(prompt).toContain('no foreign accent, yelling or stretched syllables');
});

test('H3 accepts the SPEAKER label written in an uploaded project prompt', () => {
  const source = `DURATION: 6s

MINIMAX_H3_VIDEO_LOCK_V2:
SPEAKER_ID: CHAR_* and EXACT_LINE: "..." own every line.

SCENE: CHAR_RENDI_01 faces CHAR_BAGAS_01.
LINE_ID: S01_L01. SPEAKER: CHAR_RENDI_01. EXACT_LINE: "Pak Bagas, pasar properti lagi lumpuh total..."
TIMELINE: 1-4s Rendi speaks LINE_ID S01_L01: "Pak Bagas, pasar properti lagi lumpuh total..."`;
  const prompt = compileMinimaxFirstFramePrompt(source, 6);
  expect(prompt).toContain('Rendi (S1) looks at the listener and says exactly once <d>[Indonesian] Pak Bagas, pasar properti lagi lumpuh total.</d>');
  expect(prompt.match(/Pak Bagas, pasar properti lagi lumpuh total/g)).toHaveLength(1);
  expect(prompt).not.toContain('Rendi speaks Rendi');
  expect(prompt).not.toContain('SPEAKER_ID: CHAR_*');
});

test('H3 keeps speaker IDs stable across turns and never repeats quoted timeline speech', () => {
  const source = `SCENE: CHAR_RENDI_01 faces CHAR_BAGAS_01.
LINE_ID: L1 | SPEAKER_ID: CHAR_RENDI_01 | EXACT_LINE: "Pak, tunggu."
TIMELINE: 0-2s Rendi speaks LINE_ID L1: "Pak, tunggu."
LINE_ID: L2 | SPEAKER_ID: CHAR_BAGAS_01 | EXACT_LINE: "Ada apa?"
LINE_ID: L3 | SPEAKER_ID: CHAR_RENDI_01 | EXACT_LINE: "Saya jelaskan."`;
  const prompt = compileMinimaxFirstFramePrompt(source, 10);
  expect(prompt).toContain('Rendi (S1) looks at the listener and says exactly once <d>[Indonesian] Pak, tunggu.</d>');
  expect(prompt).toContain('Bagas (S2) looks at the listener and says exactly once <d>[Indonesian] Ada apa?</d>');
  expect(prompt).toContain('Rendi (S1) looks at the listener and says exactly once <d>[Indonesian] Saya jelaskan.</d>');
  expect(prompt.match(/Pak, tunggu\./g)).toHaveLength(1);
});
import { stripMinimaxStartFrame } from './drado-storyboard';

test('MiniMax uses only named masters and a short prompt with assigned Indonesian speech', () => {
  const source = `MINIMAX_H3_VIDEO_LOCK_V1:
Old instructions with <Picture 1> as a clean opening frame.

MASTER_BINDING_MANIFEST_V2:
@CHAR_SALSA_01 | CHARACTER_MASTER_VISUAL_ONLY: Use this master.
CONFLICT_POLICY: visual master wins.

<Picture 1> is the clean start frame.
TEXT-TO-VIDEO MODE, 5 seconds, vertical 9:16.
@CHAR_SALSA_01 faces @CHAR_ANDI_01 in @LOC_APARTMENT_01. @PROP_GELAS_01 rests on the table.
0-2s: Salsa looks disappointed and slowly shakes her head. Static camera.
CANONICAL APPEARANCE LOCK: Salsa wears a black jacket regardless of the uploaded master.
LINE_ID: L1 | SPEAKER_ID: @CHAR_SALSA_01 | VOICE_ID: VOICE_SALSA_01 | EXACT_LINE: "Saya benar-benar kecewa sama kamu."
CHAR_ANDI_01 listens, mouth closed.`;
  const ids = minimaxShotMasterIds(source);
  expect(ids).toEqual(['CHAR_SALSA_01', 'CHAR_ANDI_01', 'LOC_APARTMENT_01', 'PROP_GELAS_01']);
  const result = compileMinimaxVideoPrompt(source, ids, 5);
  expect(result).toContain('<Subject 1> is person CHAR_SALSA_01 from <Picture 1>');
  expect(result).toContain('<Subject 4> is prop PROP_GELAS_01 from <Picture 4>');
  expect(result).toContain('<Subject 1> (S1), stable voice VOICE_SALSA_01, says <d>[Indonesian] Saya benar-benar kecewa sama kamu.</d>');
  expect(result).toContain('Only <Subject 1> lip-syncs; the others stay silent.');
  expect(result).toContain('no subtitles, captions, titles, or text overlays in any frame.');
  expect(result).toContain('non_diegetic_music:\nN/A');
  expect(result).not.toMatch(/STORYBOARD|opening frame|start frame|TEXT-TO-VIDEO MODE|black jacket|MASTER_BINDING_MANIFEST|CONFLICT_POLICY/i);
  expect(result.length).toBeLessThan(2000);
});

test('MiniMax retains matching wardrobe and timeline while binding face and body references', () => {
  const prompt = `SCENE: Kakek Harto gathers bottles beside Hendra at an office entrance.
CANONICAL APPEARANCE LOCK: Kakek Harto wears his brown shirt; Hendra wears a white office shirt, black trousers and an ID lanyard.
TIMELINE: 0-3s Harto gathers bottles. 3-6s Hendra steps beside him. 6-10s Hendra speaks.
SPEAKER_ID: CHAR_HENDRA_STAFF_01 | EXACT_LINE: "Pergi sana!"`;
  const result = compileMinimaxVideoPrompt(prompt, [
    { id: 'CHAR_KAKEK_HARTO_01', role: 'face' }, { id: 'CHAR_KAKEK_HARTO_01', role: 'body' },
    { id: 'CHAR_HENDRA_STAFF_01', role: 'face' }, { id: 'CHAR_HENDRA_STAFF_01', role: 'body' },
  ], 10);
  expect(result).toContain('<Subject 2> is person CHAR_HENDRA_STAFF_01 from <Picture 3> (face) and <Picture 4> (full body)');
  expect(result).toContain('Hendra wears a white office shirt, black trousers and an ID lanyard.');
  expect(result).toContain('3-6s Hendra steps beside him.');
  expect(result).toContain('<Subject 2> (S1) says <d>[Indonesian] Pergi sana!</d>');
});

test('MiniMax rejects speech without an attached speaker master', () => {
  expect(() => compileMinimaxVideoPrompt('CHAR_SALSA_01 turns.\nLINE_ID: L1 | SPEAKER_ID: CHAR_ANDI_01 | EXACT_LINE: "Pergi."', ['CHAR_SALSA_01'], 5)).toThrow('SPEAKER_ID');
  expect(() => compileMinimaxVideoPrompt('CHAR_SALSA_01 turns.\nSalsa says "Pergi."', ['CHAR_SALSA_01'], 5)).toThrow('EXACT_LINE');
  expect(() => compileMinimaxVideoPrompt('CHAR_SALSA_01 turns.\nSPEAKER_ID: CHAR_SALSA_01 | EXACT_LINE: "Pergi."\nEXACT_LINE: "Sekarang."', ['CHAR_SALSA_01'], 5)).toThrow('SPEAKER_ID');
});

test('legacy clean frame block is removed from newly generated MiniMax storyboard output', () => {
  const source = '## S01 — Konflik\n### CLEAN START FRAME — MINIMAX H3\n```text\nOld frame prompt\n```\n### MINIMAX H3 — VIDEO PROMPT\n```text\n@CHAR_SALSA_01 speaks.\n```';
  const output = stripMinimaxStartFrame(source);
  expect(output).not.toContain('Old frame prompt');
  expect(output).toContain('### MINIMAX H3 — VIDEO PROMPT');
});
