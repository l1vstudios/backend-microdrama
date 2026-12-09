import { expect, test } from 'bun:test';
import { compileOrganicVideoPrompt, videoPromptMode, videoPromptWordCount } from './drado-organic-video';
import { omniMasterReferenceGate } from './drado-master-reference';
import { omniPhysicalContinuityGate } from './drado-omni-output';
import { omniVisualToneGate } from './drado-visual-tone';

const gate = `OMNI_SPEAKER_TURN_LOCK_V1:
AUDIO_EVENT_SOURCE: Speak each unique LINE_ID exactly once.
EXCLUSIVE_SPEECH_WINDOWS: Never overlap or swap voices.

OMNI_EMOTIONAL_CAUSALITY_LOCK_V1:
PERFORMANCE_CHAIN: For every line the face changes before speech.
CONTINUOUS_ACTING: No instant reactions.

OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:
CLEAN_VIDEO_FRAME: No storyboard sheets, subtitles, captions or watermarks.
AUDIO_ONLY_SCENE: No added music.

MASTER_BINDING_MANIFEST_V2:
SOURCE_POLICY: Written master is not proof of visual attachment.
@CHAR_MAYA_01 | CHARACTER_MASTER_VISUAL_ONLY: WARDROBE_SOURCE: @CHAR_MAYA_01 master only.
@LOC_KAFE_01 | CANONICAL_MASTER_TEXT: Narrow cafe, table against the north wall.
CONFLICT_POLICY: Preserve these IDs and details.
`;

function compile(prompt: string, options: Partial<Parameters<typeof compileOrganicVideoPrompt>[0]> = {}) {
  return compileOrganicVideoPrompt({ prompt, duration: 10, aspectRatio: '9:16', storyboard: false, ...options });
}

test('01 two-character dialogue retains pre-acting and exact lines while removing gate repetition', () => {
  const original = `${gate}\n${omniMasterReferenceGate}\n\n${omniPhysicalContinuityGate}\n\n${omniVisualToneGate}\n\n@CHAR_MAYA_01 watches @CHAR_BIMA_01.\n0-2s: Maya lowers her eyes.\n2-4s: She draws a trembling breath.\nLINE_ID: L1 | SPEAKER_ID: CHAR_MAYA_01 | VOICE_ID: MAYA | 4-7s | EXACT_LINE: "Aku tidak bisa."\n@CHAR_BIMA_01 listens silently.`;
  const result = compile(original);
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('Maya lowers her eyes and she draws a trembling breath');
  expect(result.prompt).toContain('EXACT_LINE: "Aku tidak bisa."');
  expect(result.prompt).toContain('CHAR_MAYA_01 | VOICE_ID: MAYA');
  expect(result.prompt).not.toContain('OMNI_SPEAKER_TURN_LOCK_V1');
  expect(videoPromptWordCount(result.prompt)).toBeLessThan(videoPromptWordCount(original));
});

test('02 sitting keeps the preparatory bend and final seated state', () => {
  const result = compile('0-2s: Maya bends her knees.\n2-4s: She lowers onto the chair.\nEND_STATE: CHAR_MAYA_01 seated, feet on floor, facing north.', { duration: 4 });
  expect(result.valid).toBe(true);
  expect(result.prompt.indexOf('bends her knees')).toBeLessThan(result.prompt.indexOf('lowers onto the chair'));
  expect(result.prompt).toContain('END_STATE: CHAR_MAYA_01 seated, feet on floor, facing north.');
});

test('03 prop pickup keeps right-hand contact and ownership', () => {
  const result = compile('0-2s: Maya reaches for @PROP_SURAT_01.\n2-4s: Her right hand closes on the letter.\nPROP_OWNER: CHAR_MAYA_01 right hand holds PROP_SURAT_01.', { duration: 4 });
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('right hand');
  expect(result.prompt).toContain('@PROP_SURAT_01');
  expect(result.prompt.indexOf('reaches for')).toBeLessThan(result.prompt.indexOf('closes on'));
});

test('04 wardrobe master stays bound across consecutive shots', () => {
  const first = compile('@CHAR_MAYA_01 wears the approved red silk blouse.\nEND_STATE: CHAR_MAYA_01 faces the door.', { duration: 4 });
  const second = compile('@CHAR_MAYA_01 turns from the door.\nSTART_STATE: CHAR_MAYA_01 faces the door.', { duration: 4 });
  expect(first.valid && second.valid).toBe(true);
  for (const shot of [first.prompt, second.prompt]) {
    expect(shot).toContain('@CHAR_MAYA_01 approved master image identity, face, skin, body, hair and exact wardrobe: type, color, material, pattern, sleeves, layers, footwear and accessories');
  }
  expect(first.prompt).toContain('approved red silk blouse');
});

test('05 five storyboard panels remain one continuous shot', () => {
  const result = compile('STORYBOARD_ID: STORYBOARD_EP01_C01_01\nPANEL 1: Maya enters.\nPANEL 2: She slows.\nPANEL 3: She sees Bima.\nPANEL 4: She reaches the table.\nPANEL 5: She stops.\nCAMERA: Fixed wide shot.', { storyboard: true });
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('chronological keyframes of one continuous shot');
  expect(result.prompt).toContain('STORYBOARD_EP01_C01_01');
  expect(result.prompt).not.toMatch(/five (?:separate )?shots/i);
});

test('06 dialogue ownership and non-overlapping turns survive verbatim', () => {
  const result = compile('LINE_ID: L1 | 2-4s | SPEAKER_ID: CHAR_MAYA_01 | EXACT_LINE: "Pergi."\nLINE_ID: L2 | 5-7s | SPEAKER_ID: CHAR_BIMA_01 | EXACT_LINE: "Tidak."');
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('2-4s | SPEAKER_ID: CHAR_MAYA_01 | EXACT_LINE: "Pergi."');
  expect(result.prompt).toContain('5-7s | SPEAKER_ID: CHAR_BIMA_01 | EXACT_LINE: "Tidak."');
  expect(result.prompt).toContain('no ad-lib or listener lip-sync');
});

test('07 scripted transformation is allowed only for its target', () => {
  const result = compile('0-2s: Maya presses the button.\n2-4s: PROP_LAMPU_01 transforms from red to green.\nTARGET_STATE: Only PROP_LAMPU_01 changes color.', { duration: 4 });
  expect(result.valid).toBe(true);
  expect(result.prompt.indexOf('presses the button')).toBeLessThan(result.prompt.indexOf('transforms from red to green'));
  expect(result.prompt).toContain('Only the scripted target transforms');
});

test('08 opening inherits preceding ending state', () => {
  const result = compile('CONTINUITY SOURCE: previous storyboard S01 Panel 5\nSTART_STATE: Maya stands east of table, left hand empty.\nEND_STATE: Maya stands east of table, left hand holds PROP_SURAT_01.', { storyboard: true });
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('previous storyboard S01 Panel 5');
  expect(result.prompt).toContain('START_STATE: Maya stands east of table, left hand empty.');
  expect(result.prompt).toContain('END_STATE: Maya stands east of table, left hand holds PROP_SURAT_01.');
});

test('09 separate character wardrobes remain separately bound', () => {
  const result = compile('@CHAR_MAYA_01 and @CHAR_BIMA_01 face each other.\nWARDROBE: Maya keeps her red silk blouse; Bima keeps his blue denim jacket.');
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('red silk blouse');
  expect(result.prompt).toContain('blue denim jacket');
  expect(result.prompt).toContain('@CHAR_MAYA_01, @CHAR_BIMA_01 approved master image identity');
});

test('10 all authoritative master asset references are retained', () => {
  const result = compile('@CHAR_MAYA_01 enters @LOC_KAFE_01 carrying @PROP_SURAT_01.', { referenceIds: ['CHAR_BIMA_01', 'PROP_CANGKIR_01'] });
  expect(result.valid).toBe(true);
  for (const id of ['CHAR_MAYA_01', 'LOC_KAFE_01', 'PROP_SURAT_01', 'CHAR_BIMA_01', 'PROP_CANGKIR_01']) expect(result.prompt).toContain(id);
});

test('11 explicit camera movement is preserved without adding a cut', () => {
  const result = compile('CAMERA: One slow push toward Maya, no cut.\nFOCUS: Start on the letter, rack to Maya only after she reads it.');
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('One slow push toward Maya, no cut.');
  expect(result.prompt).toContain('rack to Maya only after she reads it');
  expect(result.prompt).not.toContain('reverse angle');
});

test('12 clean frame and audio rules do not leak storyboard graphics', () => {
  const result = compile('AUDIO: Quiet cafe ambience, no music.\nThe scene shows Maya at the table.');
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('no subtitles, titles, watermark, storyboard panels, labels, timecode or overlays');
  expect(result.prompt).toContain('No background music, score, backsound, designed SFX');
});

test('invalid input falls back to the approved source; mode parser defaults to LEGACY', () => {
  const result = compile('Approved action.', { duration: 0 });
  expect(result).toEqual({ prompt: 'Approved action.', valid: false, reason: 'Incomplete shot input' });
  expect(videoPromptMode()).toBe('LEGACY');
  expect(videoPromptMode('organic')).toBe('ORGANIC');
  expect(videoPromptMode('unsupported')).toBe('LEGACY');
});

test('illustrated presets keep their approved style and avoid photographic optics', () => {
  for (const visualStyle of ['anime', 'fantasy'] as const) {
    const result = compile('VISUAL STYLE LOCK: Preserve the approved character design.\n0-2s: Maya looks up.', { duration: 2, visualStyle });
    expect(result.valid).toBe(true);
    expect(result.prompt).not.toContain('photorealistic');
    expect(result.prompt).not.toContain('optical depth');
    expect(result.prompt).toContain('approved illustrated depth');
  }
});

test('conflicting durations fall back instead of inventing a new clip length', () => {
  const source = 'DURATION: 4s\nDURATION: 6s\nMaya looks up.';
  expect(compile(source, { duration: 4 })).toEqual({ prompt: source, valid: false, reason: 'Conflicting approved duration' });
});

test('fragmented facial beats become one ordered performance sentence', () => {
  const source = '0-1s: Maya looks down.\n1-2s: She shakes her head.\n2-3s: She raises her eyebrows.\n3-4s: She looks toward Bima.';
  const result = compile(source, { duration: 4 });
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('Maya looks down, she shakes her head, she raises her eyebrows, and she looks toward Bima.');
  expect(result.prompt).not.toContain('0-1s');
  expect(result.prompt).not.toContain('1-2s');
  expect(result.prompt.indexOf('looks down')).toBeLessThan(result.prompt.indexOf('raises her eyebrows'));
});

test('verbose master-sheet manifest stays internal while shot references and dialogue survive', () => {
  const source = [
    'SHOT_WARDROBE_MASTER_ONLY_LOCK_V1:',
    'WARDROBE_SOURCE: The approved character image owns the wardrobe.',
    '',
    'MASTER_BINDING_MANIFEST_V2:',
    'SOURCE_POLICY: Text is not proof of visual approval.',
    '@CHAR_SARI_01 | CHARACTER_MASTER_VISUAL_ONLY: Exact approved wardrobe.',
    '@LOC_CAFE_VIP_01 | CANONICAL_MASTER_TEXT: Create a four-panel location reference sheet. PANEL 1: north wall. PANEL 2: south window. PANEL 3: reverse view. PANEL 4: doorway.',
    '@PROP_CARD_01 | CANONICAL_MASTER_TEXT: Create a product reference sheet. --- Storyboard table with duplicate dialogue metadata.',
    'CONFLICT_POLICY: Keep masters stable.',
    '',
    'CAMERA: Fixed wide view from the south.',
    'START_STATE: Sari sits on the left side of the sofa.',
    'LINE_ID: L1 | SPEAKER_ID: CHAR_SARI_01 | EXACT_LINE: "Kamu yakin?"',
  ].join('\n');
  const result = compile(source, { storyboard: true, storyboardId: 'STORYBOARD_EP01_C01_01' });
  expect(result.valid).toBe(true);
  expect(result.prompt).toContain('@CHAR_SARI_01');
  expect(result.prompt).toContain('@LOC_CAFE_VIP_01');
  expect(result.prompt).toContain('@PROP_CARD_01');
  expect(result.prompt).toContain('STORYBOARD_EP01_C01_01');
  expect(result.prompt).toContain('EXACT_LINE: "Kamu yakin?"');
  expect(result.prompt).not.toContain('four-panel location reference sheet');
  expect(result.prompt).not.toContain('duplicate dialogue metadata');
});
