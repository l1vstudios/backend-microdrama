import { expect, test } from 'bun:test';
import { enforcePromptProductionLocks, normalizeEscapedMarkdown } from './drado-omni-output';

test('MiniMax output receives an automatic duration and second map when absent', () => {
  const input = '## S01 — 00:00–00:06 | 6s | Confrontation\n### MINIMAX H3 — VIDEO PROMPT\n```text\nACTION: Harto faces Hendra.\nCAMERA: Pull back to an aerial wide shot.\nSPEAKER: CHAR_HARTO_01 | EXACT_LINE: "Jangan pergi."\n```';
  const output = enforcePromptProductionLocks(input);
  expect(output).toContain('DURATION: 6s');
  expect(output).toContain('TIMELINE: 0-1s visible pre-acting; 1-5s');
  expect(output).toContain('5-6s immediate reaction and stable end state');
  expect(output).toContain("Hold the clean frame's medium angle");
  expect(output).toContain('CAMERA: Eye-level medium shot holds the same visible actor faces.');
  expect(output).not.toContain('Pull back to an aerial wide shot.');
  expect(output).toContain('SPEAKER_ID: CHAR_HARTO_01 | EXACT_LINE: "Jangan pergi."');
});

test('repairs escaped Markdown prompt sections without changing normal prompts', () => {
  const escaped = '## S04 — Panggilan\n\n### Peta 5 panel\\n| Panel | Beat |\\n| --- | --- |\\n===== COPY START: STORYBOARD_EP01_C04_01 =====\\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\\n```text\\nSTORYBOARD_ID: STORYBOARD_EP01_C04_01\\nEXACT_LINE: \\"Saya sudah lihat semuanya.\\"\\n```\\n### OMNI FLASH — VIDEO PROMPT\\n```text\\nVIDEO: 10 seconds\\n```';
  const repaired = normalizeEscapedMarkdown(escaped);
  expect(repaired).toContain('\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n```text\n');
  expect(repaired).toContain('EXACT_LINE: "Saya sudah lihat semuanya."');
  expect(repaired).toContain('\n### OMNI FLASH — VIDEO PROMPT\n```text\n');
  expect(normalizeEscapedMarkdown(repaired)).toBe(repaired);
  const ordinary = '### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n```text\nWRITE_LITERAL: \\n\n```';
  expect(normalizeEscapedMarkdown(ordinary)).toBe(ordinary);
});

test('storyboard and Omni prompts receive the same scene color rules', () => {
  const input = [
    '## S01 — Opening\n',
    '### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n',
    '```text\nSTORYBOARD_ID: FIRST\n```\n',
    '### OMNI FLASH — VIDEO PROMPT\n',
    '===== COPY START: EP01_C01 OMNI =====\n',
    '```text\nSTORYBOARD_ID: STORYBOARD_EP01_C01_01\n```\n',
    '## S02 — Reaction\n',
    '### OMNI FLASH — VIDEO PROMPT\n',
    '~~~text\n===== COPY START: EP01_C02 OMNI =====\nSECOND VIDEO_FRAME\n===== COPY END =====\n~~~\n',
  ].join('');
  const output = enforcePromptProductionLocks(input);
  expect(output).toContain('```text\nSHOT_WARDROBE_MASTER_ONLY_LOCK_V1');
  expect(output).toContain('STORYBOARD_OUTPUT_FRAME_LOCK_V2');
  expect(output).toContain('SHEET_ASPECT_RATIO: Native 9:16 vertical portrait canvas');
  expect(output).toContain('STORYBOARD_VISUAL_TONE_COLOR_LOCK_V1');
  expect(output).toContain('FIVE_PANEL_GRADE:');
  expect(output).toContain('MATCH_STORYBOARD_COLOR:');
  expect(output.match(/STORYBOARD_VISUAL_TONE_COLOR_LOCK_V1/g)).toHaveLength(1);
  expect(output.match(/STORYBOARD_SPEAKER_TURN_LOCK_V1/g)).toHaveLength(1);
  expect(output.match(/STORYBOARD_CHARACTER_MASTER_BINDING_V1/g)).toHaveLength(1);
  expect(output).toContain('MASTER_SOURCE_PER_CHARACTER:');
  expect(output).toContain('PANEL_SPEAKER_MAP:');
  expect(output).toContain('VISIBLE_MOUTH_OWNER:');
  expect(output).toContain('OMNI_MASTER_REFERENCE_LOCK_V1');
  expect(output).toContain('OMNI_PHYSICAL_CONTINUITY_GATE_V2');
  expect(output).toContain('~~~text\n===== COPY START: EP01_C02 OMNI =====\nSHOT_WARDROBE_MASTER_ONLY_LOCK_V1');
  expect(output.match(/OMNI_PHYSICAL_CONTINUITY_GATE_V2/g)).toHaveLength(2);
  expect(output.match(/OMNI_EMOTIONAL_CAUSALITY_LOCK_V1:/g)).toHaveLength(2);
  expect(output.match(/OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:/g)).toHaveLength(2);
  expect(output).toContain('The first frame is the story world, never the storyboard sheet');
  expect(output).toContain('No background music, score, soundtrack');
  expect(output).toContain('including the final shot of the previous episode');
  expect(output).toContain('a subtle facial change; the face changes before the first word');
  expect(output).toContain('Every non-speaker remains emotionally active');
  expect(output.match(/OMNI_VISUAL_TONE_COLOR_LOCK_V1/g)).toHaveLength(2);
  expect(output.match(/OMNI_SPEAKER_TURN_LOCK_V1/g)).toHaveLength(4);
  expect(output).toContain('AUDIO_EVENT_SOURCE:');
  expect(output).toContain('EXCLUSIVE_SPEECH_WINDOWS:');
  expect(output).toContain('ONE_VOICE_ONE_MOUTH:');
  expect(output.match(/PALETTE_HIERARCHY:/g)).toHaveLength(3);
  expect(output.match(/LIVING_COLOR:/g)).toHaveLength(3);
  expect(output.match(/COLOR_CONTINUITY:/g)).toHaveLength(3);
  expect(output).toContain('STATIC_SET_ANCHORS:');
  expect(output).toContain('HAND_CONTACT_CHAIN:');
  expect(output).toContain('MULTI_PERSON_OTS:');
  expect(output).toContain('SPEAKER_LOCK:');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('adds the color lock to an Omni prompt that already has its physical lock', () => {
  const input = '### OMNI FLASH — VIDEO PROMPT\n```text\nOMNI_PHYSICAL_CONTINUITY_GATE_V2:\nExisting physical rules.\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output.match(/OMNI_PHYSICAL_CONTINUITY_GATE_V2/g)).toHaveLength(1);
  expect(output.match(/OMNI_VISUAL_TONE_COLOR_LOCK_V1/g)).toHaveLength(1);
  expect(output.match(/OMNI_SPEAKER_TURN_LOCK_V1/g)).toHaveLength(1);
  expect(output.match(/OMNI_EMOTIONAL_CAUSALITY_LOCK_V1:/g)).toHaveLength(1);
  expect(output.match(/OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:/g)).toHaveLength(1);
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('keeps an existing emotional lock once and leaves the dialogue unchanged', () => {
  const input = '### OMNI FLASH — VIDEO PROMPT\n```text\nOMNI_EMOTIONAL_CAUSALITY_LOCK_V1:\nCustom acting direction.\nEXACT_LINE: "Aku tahu."\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output.match(/OMNI_EMOTIONAL_CAUSALITY_LOCK_V1:/g)).toHaveLength(1);
  expect(output).toContain('EXACT_LINE: "Aku tahu."');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('keeps an existing clean-frame and audio lock once', () => {
  const input = '### OMNI FLASH — VIDEO PROMPT\n```text\nOMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:\nCustom no-music rule.\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output.match(/OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:/g)).toHaveLength(1);
  expect(output.match(/OMNI_ONE_PASS_DELIVERY_LOCK_V1:/g)).toHaveLength(1);
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('existing storyboard locks are not repeated and keyframes receive a vertical master lock', () => {
  const input = '### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n```text\nSTORYBOARD_VISUAL_TONE_COLOR_LOCK_V1:\nExisting color direction.\nSTORYBOARD_SPEAKER_TURN_LOCK_V1:\nExisting speaker direction.\nSTORYBOARD_CHARACTER_MASTER_BINDING_V1:\nExisting master direction.\n```\n### NANO BANANA PRO — IMAGE KEYFRAME\n```text\nKEYFRAME_ID: FIRST\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output.match(/STORYBOARD_CHARACTER_MASTER_BINDING_V1/g)).toHaveLength(1);
  expect(output.match(/NANO_MASTER_REFERENCE_LOCK_V1/g)).toHaveLength(1);
  expect(output).toContain('OUTPUT_ASPECT_RATIO: 9:16 vertical portrait');
  expect(output).toContain('KEYFRAME_ID: FIRST');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('legacy 16:9 storyboard instructions become 9:16 and source character appearance from the master', () => {
  const input = '- **Format Frame:** 16:9 horizontal untuk lembar referensi Storyboard Nano Banana Pro; 9:16 vertikal murni untuk hasil video final Omni Flash.\n## S01 — Board\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n```text\n@CHAR_RANIA_01 | CANONICAL_MASTER_TEXT: Five-view character master on horizontal 16:9 sheet.\nBOARD_ASPECT_RATIO: 16:9\nSTORYBOARD VISUAL READABILITY LOCK: exactly 5 panels in one horizontal 16:9 image, one row.\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output).toContain('BOARD_ASPECT_RATIO: 9:16');
  expect(output).toContain('STORYBOARD VISUAL READABILITY LOCK: native vertical 9:16');
  expect(output).toContain('@CHAR_RANIA_01 | CHARACTER_MASTER_VISUAL_ONLY:');
  expect(output).not.toContain('Five-view character master on horizontal 16:9 sheet');
  expect(output).toContain('**Format Frame:** 9:16 vertikal untuk lembar referensi Storyboard Nano Banana Pro');
  expect(output.match(/STORYBOARD_OUTPUT_FRAME_LOCK_V2:/g)).toHaveLength(1);
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('character master sheet gets five views and face anchors get a derivative lock', () => {
  const input = '### NANO BANANA PRO — CHARACTER MASTER SHEET\n```text\nCHARACTER_ID: CHAR_RANIA_01\n```\n### NANO BANANA PRO — FACE ANCHOR\n```text\nOne portrait.\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output).toContain('CHARACTER_MASTER_FIVE_VIEW_LOCK_V1:');
  expect(output).toContain('full body anatomical LEFT profile');
  expect(output).toContain('full body anatomical RIGHT profile');
  expect(output).toContain('NANO_ASSET_DERIVATIVE_LOCK_V1:');
  expect(output).toContain('One portrait.\n```');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('Omni heading with a duration still receives the speaker lock', () => {
  const input = '### OMNI FLASH — [10s] VIDEO PROMPT\n```text\nLINE_ID: S01_L01\n```\n';
  const output = enforcePromptProductionLocks(input);
  expect(output).toContain('OMNI_SPEAKER_TURN_LOCK_V1:');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('notes without a production prompt remain unchanged', () => {
  const notes = '## Catatan produksi\n| Shot | Aspek |\n| --- | --- |\n| S01 | Meja diam |\n';
  expect(enforcePromptProductionLocks(notes)).toBe(notes);
});

test('new Nano and Omni shot prompts bind the same concrete project masters', () => {
  const history = [{ role: 'assistant' as const, content: [
    '## ASSET NAME FOR FLOW: CHAR_RANIA_01',
    '### NANO BANANA PRO — CHARACTER MASTER SHEET',
    '```text',
    'FACE: angular jaw, warm brown skin, black hijab with a left fold.',
    'OUTFIT: blue cotton coat, silver ring on anatomical right hand.',
    '```',
    '## ASSET NAME FOR FLOW: LOC_KAFE_01',
    'SET: dark green wall, oak table to camera left, window on the right.',
  ].join('\n') }];
  const answer = [
    '## S01 — Opening',
    '### NANO BANANA PRO — IMAGE KEYFRAME',
    '```text',
    'Rania @CHAR_RANIA_01 reaches across @LOC_KAFE_01.',
    '```',
    '### OMNI FLASH — VIDEO PROMPT',
    '```text',
    'Animate the planned action for 10 seconds.',
    '```',
  ].join('\n');
  const output = enforcePromptProductionLocks(answer, history);
  expect(output.match(/MASTER_BINDING_MANIFEST_V2:/g)).toHaveLength(2);
  expect(output.match(/@CHAR_RANIA_01 \| CHARACTER_MASTER_VISUAL_ONLY:/g)).toHaveLength(2);
  expect(output).not.toContain('blue cotton coat');
  expect(output.match(/SHOT_WARDROBE_MASTER_ONLY_LOCK_V1:/g)).toHaveLength(2);
  expect(output.match(/@LOC_KAFE_01 \| CANONICAL_MASTER_TEXT: SET: dark green wall/g)).toHaveLength(2);
  expect(enforcePromptProductionLocks(output, history)).toBe(output);
});

test('a newly written master in the same answer is bound without claiming a visual attachment', () => {
  const answer = [
    '## ASSET NAME FOR FLOW: CHAR_DINA_01',
    'FACE: round face and short wavy hair. STATUS: DESIGNED.',
    '## S01 — First encounter',
    '### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE',
    '```text',
    'Panel 1: CHAR_DINA_01 enters.',
    '```',
    '### OMNI FLASH — VIDEO PROMPT',
    '```text',
    'Animate the five panels.',
    '```',
  ].join('\n');
  const output = enforcePromptProductionLocks(answer);
  expect(output.match(/@CHAR_DINA_01 \| CHARACTER_MASTER_VISUAL_ONLY:/g)).toHaveLength(2);
  expect(output).toContain('not proof that an image was generated, attached, visually checked or approved');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('later user correction is carried into both shot prompts with higher priority', () => {
  const history = [
    { role: 'assistant' as const, content: '## ASSET NAME FOR FLOW: CHAR_RANIA_01\nHAIR: long black hair. OUTFIT: white jacket.' },
    { role: 'user' as const, content: 'Ubah Rania: rambut pendek, jaket tetap putih.' },
  ];
  const answer = '## S01 — Opening\n### NANO BANANA PRO — IMAGE KEYFRAME\n```text\n@CHAR_RANIA_01 walks in.\n```\n### OMNI FLASH — VIDEO PROMPT\n```text\nAnimate her entrance.\n```';
  const output = enforcePromptProductionLocks(answer, history);
  expect(output).not.toContain('jaket tetap putih');
  expect(output.match(/WARDROBE_SOURCE: @CHAR_RANIA_01 master only/g)).toHaveLength(2);
  expect(output).toContain('Later explicit user directives override conflicting earlier baseline details');
});

test('new asset anchors inherit their master and location masters get a stable design lock', () => {
  const answer = [
    '## ASSET NAME FOR FLOW: CHAR_RANIA_01',
    'FACE: angular jaw, black hijab. OUTFIT: blue coat.',
    '### NANO BANANA PRO — FACE ANCHOR',
    '```text',
    'Close portrait.',
    '```',
    '## ASSET NAME FOR FLOW: LOC_KAFE_01',
    '### NANO BANANA PRO — LOCATION MASTER',
    '```text',
    'Oak table under a north window.',
    '```',
  ].join('\n');
  const output = enforcePromptProductionLocks(answer);
  expect(output).toContain('NANO_ASSET_DERIVATIVE_LOCK_V1:');
  expect(output).toContain('@CHAR_RANIA_01 | CANONICAL_MASTER_TEXT: FACE: angular jaw');
  expect(output).toContain('NANO_WORLD_MASTER_LOCK_V1:');
  expect(output).toContain('Oak table under a north window.');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('a referenced ID without a master is flagged instead of being presented as locked', () => {
  const answer = '## S01 — Opening\n### NANO BANANA PRO — IMAGE KEYFRAME\n```text\n@CHAR_UNKNOWN_01 enters.\n```\n### OMNI FLASH — VIDEO PROMPT\n```text\nContinue the shot.\n```';
  const output = enforcePromptProductionLocks(answer);
  expect(output.match(/@CHAR_UNKNOWN_01 \| CHARACTER_MASTER_VISUAL_ONLY:/g)).toHaveLength(2);
  expect(output.match(/MASTER_SOURCE_MISSING: Define and visually check this master/g)).toHaveLength(2);
  expect(output).not.toContain('@CHAR_UNKNOWN_01 | CANONICAL_MASTER_TEXT:');
});

test('legacy shot wardrobe descriptions become master references in storyboard and Omni copy blocks', () => {
  const input = [
    '## S01 — Wardrobe',
    '### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE',
    '```text',
    '@CHAR_IBU_01 | CANONICAL_MASTER_TEXT: Brown batik and frayed cardigan.',
    'MASTER_SOURCE_PER_CHARACTER: Repeat full outfit colors and materials.',
    '- CHAR_IBU_01: Brown batik and frayed cardigan, standing at the table.',
    '```',
    '### OMNI FLASH — VIDEO PROMPT',
    '```text',
    '@CHAR_IBU_01 | CANONICAL_MASTER_TEXT: Brown batik and frayed cardigan.',
    'CANONICAL CONTINUITY LOCK: Brown batik and frayed cardigan remain unchanged.',
    '```',
  ].join('\n');
  const output = enforcePromptProductionLocks(input);
  expect(output.match(/SHOT_WARDROBE_MASTER_ONLY_LOCK_V1:/g)).toHaveLength(2);
  expect(output).not.toMatch(/Brown batik|frayed cardigan/);
  expect(output.match(/@CHAR_IBU_01 \| CHARACTER_MASTER_VISUAL_ONLY:/g)).toHaveLength(2);
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('panel wardrobe prose follows the master while quoted dialogue stays exact', () => {
  const input = '## S01 — Scene\n### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE\n```text\nPANEL 1: Ibu in brown batik and frayed cardigan holds a cup. | EXACT_LINE: "Batik ini punya saya."\n```\n### OMNI FLASH — VIDEO PROMPT\n```text\n0–2s: Dian unties his black apron.\n```';
  const output = enforcePromptProductionLocks(input);
  expect(output).toContain('PANEL 1: Ibu in wardrobe from the named character master and cardigan from the named character master holds a cup.');
  expect(output).toContain('EXACT_LINE: "Batik ini punya saya."');
  expect(output).toContain('Dian unties his apron from the named character master.');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('a manually copied video block carries Drado duration and active camera direction', () => {
  const answer = '## S01 — 00:00–00:06 | 6s | Scene\n### OMNI FLASH — VIDEO PROMPT\n```text\nCOPY START\n@CHAR_A_01 watches @CHAR_B_01.\nCOPY END\n```';
  const output = enforcePromptProductionLocks(answer);
  const videoBlock = /### OMNI FLASH — VIDEO PROMPT\n```text\n([\s\S]*?)\n```/.exec(output)?.[1] || '';
  expect(videoBlock).toContain('DURATION: 6s');
  expect(videoBlock).toContain('ACTIVE_CAMERA_AND_EXPRESSION_BRIDGE:');
  expect(videoBlock).toContain('same side of the 180-degree axis');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});

test('copyable Omni prompt removes positive soundtrack and surprise SFX cues', () => {
  const answer = '## S01 — 00:00–00:06 | 6s | Scene\n### OMNI FLASH — VIDEO PROMPT\n```text\nCOPY START\nMUSIC: suspense score\nSFX: jump-scare sting\nAUDIO: loud whoosh\nLINE_ID: L1 | 1-3s | SPEAKER_ID: CHAR_A_01 | EXACT_LINE: "Jangan pergi."\nCOPY END\n```';
  const output = enforcePromptProductionLocks(answer);
  expect(output).not.toContain('MUSIC: suspense score');
  expect(output).not.toContain('SFX: jump-scare sting');
  expect(output).not.toContain('AUDIO: loud whoosh');
  expect(output).toContain('EXACT_LINE: "Jangan pergi."');
  expect(output).toContain('No background music, score, soundtrack');
  expect(output).toContain('SINGLE_CAST_INSTANCE:');
  expect(output).toContain('OMNI_ONE_PASS_DELIVERY_LOCK_V1:');
});

test('future MiniMax prompt blocks remove rapid-blink directions and lock Indonesian delivery', () => {
  const answer = '## S01 — 00:00–00:06 | 6s | Konflik\n### MINIMAX H3 — VIDEO PROMPT\n```text\nSCENE: Rendi eyes blinking rapidly while Bagas faces him.\n0-2s: Rendi blinks rapidly.\nLINE_ID: L1 | SPEAKER_ID: CHAR_BAGAS_01 | EXACT_LINE: "Kamu pikir ini yayasan amal?"\nDELIVERY: Rendi speaks with an English accent.\n```';
  const output = enforcePromptProductionLocks(answer);
  expect(output).toContain('SCENE: Rendi eyes remain steady while Bagas faces him.');
  expect(output).not.toContain('eyes blinking rapidly');
  expect(output).toContain('0-2s: Rendi keeps a steady gaze.');
  expect(output).toContain('EXACT_LINE: "Kamu pikir ini yayasan amal?"');
  expect(output).toContain('DELIVERY: Native Indonesian speaker, natural everyday Jakarta pronunciation');
  expect(output).toContain('Eyes stay steady without rapid flutter or repeated blinking.');
  expect(enforcePromptProductionLocks(output)).toBe(output);
});
