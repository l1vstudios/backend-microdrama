import { omniVisualToneGate, storyboardVisualToneGate } from './drado-visual-tone';
import { omniSpeakerTurnGate, storyboardSpeakerTurnGate } from './drado-speaker-lock';
import { characterMasterFiveViewGate, storyboardCharacterMasterGate } from './drado-character-master-rules';
import { collectMasterText, masterBindingManifest, nanoAssetDerivativeGate, nanoMasterReferenceGate, nanoWorldMasterGate, omniMasterReferenceGate, shotWardrobeMasterOnlyGate } from './drado-master-reference';
import type { MasterHistoryMessage } from './drado-master-reference';
import { storyboardVerticalLayoutGate } from './drado-storyboard-image-rules';
import { omniEmotionalCausalityLock } from './drado-emotional-causality';
import { omniOnePassDeliveryLock, omniVideoIntegrityGate, sanitizeOmniAudioPrompt } from './drado-video-integrity';
import { minimaxDeliveryRule, minimaxVideoPromptGate } from './drado-video-target';
import { plannedMinimaxShotSeconds, plannedShotSeconds } from './drado-shot-duration';
import { normalizeMinimaxFramingLine, normalizeMinimaxVocalAction } from './drado-minimax-prompt';

/** Put stable production locks inside every copyable Omni prompt. */
export const omniPhysicalContinuityGate = `OMNI_PHYSICAL_CONTINUITY_GATE_V2:
STORYBOARD_SOURCE: Five storyboard panels show successive moments of one scene, not five simultaneous copies of the cast. Follow the numbered actions and dialogue; use the camera plan in this video prompt. Render one clean live-action frame at a time without grid/text.
STATIC_SET_ANCHORS: Table, four legs, chairs, doors, lamps and tabletop objects keep physical marks; after occlusion they reappear unchanged. Cuts alter projection, never placement.
IDENTITY_INSTANCE_LOCK: Exactly one physical body and one face per named character at every instant, matching the cast IDs and master images. A close-up, reflection, foreground shoulder, reverse angle or later storyboard panel is the SAME person, never a second instance. Do not combine five storyboard cards into one frame. No duplicate people, ghost figures, cloned faces, unexplained extras, additional mouths, or extra limbs; if a person leaves frame, they remain at their real world mark and may return only by a visible path or planned camera move.
MULTI_PERSON_OTS: Use OTS only when the shot prompt explicitly plans it. Follow the planned tracking path and expression push-in; never invent a reverse angle beyond the shot's camera plan.
ACTIVE_CAMERA_AND_EXPRESSION_BRIDGE: Track the subject's purposeful action and use a motivated push-in to reveal facial emotion. Before a planned cut or reverse to another character, finish the current speaker's line, move close enough to read the origin character's expression, then switch on a reaction or action beat. Keep both world positions fixed and the camera on the same side of the 180-degree axis; no abrupt orbit or static dead air.
ACTION_AND_DIALOGUE_FIT: Complete every spoken line through its last phoneme and every hand, prop, step or sitting action through physical contact before the clip ends. Keep a brief visible reaction and stable end-state for the next shot. If the planned dialogue, camera bridge and action cannot fit naturally in this duration, lengthen to the next allowed 4/6/8/10s or split the shot in the script before rendering; never rush speech, cut midword, freeze midgesture or skip a movement phase.
SPEAKER_LOCK: One named voice and lip-sync owner per window; others react silently. No overlap, repetitions or voice swaps. Apply OMNI_SPEAKER_TURN_LOCK_V1 for the full dialogue event map.
HAND_CONTACT_CHAIN: Arms connect anatomically; named hands hold props. Actors move around fixed furniture.`;

const omniHeading = /^\s*(?:#{1,6}\s+)?OMNI(?:\s+FLASH)?\s*[—–:-]\s*(?:\[[^\]\r\n]+\]\s*|\d+(?:\.\d+)?s\s*)?VIDEO\s+PROMPT\b/i;
const minimaxHeading = /^\s*(?:#{1,6}\s+)?MINIMAX(?:\s+H3)?\s*[—–:-]\s*VIDEO\s+PROMPT\b/i;
const cleanStartFrameHeading = /^\s*(?:#{1,6}\s+)?CLEAN\s+START\s+FRAME\s*[—–:-]\s*MINIMAX(?:\s+H3)?\b/i;
const storyboardHeading = /^\s*(?:#{1,6}\s+)?NANO\s+BANANA\s+PRO\s*[—–:-]\s*5-PANEL\s+STORYBOARD\s+REFERENCE\b/i;
const characterMasterHeading = /^\s*(?:#{1,6}\s+)?NANO\s+BANANA\s+PRO\s*[—–:-]\s*CHARACTER\s+MASTER(?:\s+SHEET)?\b/i;
const worldMasterHeading = /^\s*(?:#{1,6}\s+)?NANO\s+BANANA\s+PRO\s*[—–:-]\s*(?:(?:LOCATION|PROP)\s+MASTER|MASTER\s+IMAGE)\b/i;
const derivativeHeading = /^\s*(?:#{1,6}\s+)?NANO\s+BANANA\s+PRO\s*[—–:-]\s*(?:FACE|OUTFIT|WARDROBE)\s+ANCHOR\b/i;
const keyframeHeading = /^\s*(?:#{1,6}\s+)?NANO\s+BANANA\s+PRO\s*[—–:-]\s*(?:IMAGE(?:\s+(?:KEYFRAME|PROMPT))?|KEYFRAME)\b/i;
const markdownHeading = /^\s*#{1,6}\s+\S/;
const fenceLine = /^\s*(`{3,}|~{3,})([^\r\n]*)/;
const shotHeading = /^\s*#{1,3}\s+(?:S|SHOT\s+S?)(\d+)\b/i;
const assetHeading = /^\s*(?:#{1,3}\s+)?ASSET NAME FOR FLOW:\s*@?((?:CHAR|LOC|PROP)_[A-Z0-9_]+)\b/i;
const assetIds = (content: string) => (content.match(/\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g) || []).filter(id => !/^(?:CHAR|LOC|PROP)_(?:ID|NAMA|NAME|OWNER|STATE)$/.test(id));
const storyboardReadability = 'STORYBOARD VISUAL READABILITY LOCK: native vertical 9:16 storyboard sheet with exactly five numbered cards in a 2-2-1 grid: Panels 1–2 top, Panels 3–4 middle, Panel 5 full-width bottom. Read 1→5. Choose 4/6/8/10s for this shot; label each panel with its actual successive time interval from 0s through the chosen end time, short legible captions, and no extra panels. Each panel carries purposeful action or reaction. Show camera tracking and an expression push-in before any reverse angle to another character.';
const wardrobeWords = /\b(?:batik|kebaya|cardigan|suit|jacket|coat|shirt|apron|tie|dress|blouse|uniform|wardrobe|outfit|garment|hijab|jas|dasi|kemeja|celemek|seragam|pakaian|kostum)\b/i;
const wardrobeAdjective = '(?:black|white|brown|gray|grey|charcoal|slate-gray|maroon|red|blue|green|cream|beige|faded|weathered|frayed|lusuh|cokelat|hitam|putih|abu-abu)';
const adjectiveBeforeGarment = new RegExp(`\\b(?:${wardrobeAdjective}\\s+){1,3}(batik|kebaya|cardigan|suit|jacket|coat|shirt|apron|tie|dress|blouse|uniform|jas|dasi|kemeja|celemek|seragam)\\b`, 'gi');
const adjectiveAfterGarment = new RegExp(`\\b(batik|kebaya|cardigan|suit|jacket|coat|shirt|apron|tie|dress|blouse|uniform|jas|dasi|kemeja|celemek|seragam)\\s+(?:${wardrobeAdjective})(?=\\b)`, 'gi');
const characterManifest = (id: string, hasMaster: boolean) => `@${id} | CHARACTER_MASTER_VISUAL_ONLY: Identity, hair, body, wardrobe and accessories must match the actual approved attached @${id} master image exactly. WARDROBE_SOURCE: @${id} master only; no garment description or invented substitute in this shot. ${hasMaster ? 'Written master exists; visual attachment and approval still require verification.' : 'MASTER_SOURCE_MISSING: Define and visually check this master before rendering.'}`;

function normalizeShotWardrobeLine(line: string): string {
  const master = /^(\s*)@(CHAR_[A-Z0-9_]+) \| CANONICAL_MASTER_TEXT:/.exec(line);
  if (master) return `${master[1]}${characterManifest(master[2], true)}\n`;
  if (/^MASTER_SOURCE_PER_CHARACTER:/i.test(line)) return 'MASTER_SOURCE_PER_CHARACTER: Name each visible character with its actual master asset tag and attach that approved master image. Match its face, profile, body and wardrobe visually; do not repeat garment names, colors, patterns or materials in this shot prompt. Typed IDs alone do not attach images.\n';
  if (/^CANONICAL CONTINUITY LOCK:/i.test(line) && wardrobeWords.test(line)) return 'CANONICAL CONTINUITY LOCK: Preserve each named character face, hair, body and wardrobe exactly from its approved attached master image; preserve location, props, physical state and previous shot handoff. No costume redesign or recolor.\n';
  const character = /^(\s*-\s+)(CHAR_[A-Z0-9_]+):/.exec(line);
  if (character && wardrobeWords.test(line)) return `${character[1]}@${character[2]}: Appearance and wardrobe from the approved attached @${character[2]} master; follow panel actions and prop ownership.\n`;
  if (/^COLOR & TONE:/i.test(line) && wardrobeWords.test(line)) return 'COLOR & TONE: Follow the approved scene visual bible and lighting; preserve every character wardrobe color from its attached master without naming or redesigning garments here.\n';
  if (/^\s*@(LOC|PROP)_/.test(line)) return line;
  const dialogue = /\bEXACT_LINE\s*:/i.exec(line);
  const visual = dialogue ? line.slice(0, dialogue.index) : line;
  const spoken = dialogue ? line.slice(dialogue.index) : '';
  const normalized = visual
    .replace(adjectiveBeforeGarment, (_phrase, garment: string) => /^(?:batik|kebaya)$/i.test(garment) ? 'wardrobe from the named character master' : `${garment} from the named character master`)
    .replace(adjectiveAfterGarment, (_phrase, garment: string) => /^(?:batik|kebaya)$/i.test(garment) ? 'wardrobe from the named character master' : `${garment} from the named character master`)
    .replace(/\bbatik\b/gi, 'wardrobe from the named character master');
  return normalized + spoken;
}

function normalizeMinimaxOutputLine(line: string): string {
  const framed = normalizeMinimaxFramingLine(line).replace(/\bSPEAKER\s*[:=]\s*@?(CHAR_[A-Z0-9_]+)/gi, 'SPEAKER_ID: $1');
  if (/^\s*DELIVERY\s*:/i.test(framed)) return `${minimaxDeliveryRule}${framed.endsWith('\n') ? '\n' : ''}`;
  if (/^\s*EYES\s*:\s*(?:no|avoid|without)\b/i.test(framed)) return framed;
  return /^\s*(?:(?:SCENE|ACTION|PRE_ACTING|REACTION|TIMELINE|VISUAL|START_STATE|END_STATE|EYES|PERFORMANCE)\s*:|\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s\s*:)/i.test(framed)
    ? normalizeMinimaxVocalAction(framed) : framed;
}

export function normalizeStoryboardSheetRatio(content: string): string {
  return content
    .replace(/^(-\s*\*\*Format Frame:\*\*\s*)16:9 horizontal untuk lembar referensi Storyboard Nano Banana Pro/gim, '$1' + '9:16 vertikal untuk lembar referensi Storyboard Nano Banana Pro')
    .replace(/^STORYBOARD VISUAL READABILITY LOCK:[^\n]*/gim, storyboardReadability)
    .replace(/^(\s*(?:BOARD|STORYBOARD)_ASPECT_RATIO:\s*)16:9\b/gim, (_line, prefix: string) => `${prefix}9:16`);
}

/** Repair a model response that escaped most Markdown line breaks as literal `\n`. */
export function normalizeEscapedMarkdown(content: string): string {
  const escapedNewlines = content.match(/\\n/g)?.length || 0;
  const realNewlines = content.match(/\n/g)?.length || 0;
  if (escapedNewlines < 5 || escapedNewlines <= realNewlines * 2) return content;
  if (!/\\n(?:#{2,6}\s|```|={3,}\s*COPY START:)/i.test(content)) return content;
  return content.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\"/g, '"');
}

/** Keeps wording and fences intact, inserting missing locks once per production prompt. */
export function enforcePromptProductionLocks(content: string, messages: MasterHistoryMessage[] = []): string {
  content = normalizeStoryboardSheetRatio(content);
  const lines = content.split(/(?<=\n)/);
  const masters = collectMasterText(messages, content);
  const shotStarts = lines.flatMap((line, index) => shotHeading.test(line) ? [index] : []);
  const shotAssets = new Map<number, string[]>();
  for (let position = 0; position < shotStarts.length; position++) {
    const start = shotStarts[position];
    let end = shotStarts[position + 1] ?? lines.length;
    for (let index = start + 1; index < end; index++) {
      if (/^\s*#{1,2}\s+\S/.test(lines[index]) && !shotHeading.test(lines[index])) { end = index; break; }
    }
    shotAssets.set(start, assetIds(lines.slice(start, end).join('')));
  }
  const output: string[] = [];
  let pendingPrompt: 'omni' | 'minimax' | 'storyboard' | 'character-master' | 'world-master' | 'asset-derivative' | 'keyframe' | undefined;
  let activePrompt: typeof pendingPrompt;
  let fence: { char: string; length: number } | undefined;
  let gateAfterIndex = -1;
  let missingGates: string[] = [];
  let currentShotAssets: string[] = [];
  let currentShotSeconds: number | undefined;
  let currentAssetId = '';
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (shotAssets.has(index)) { currentShotAssets = shotAssets.get(index)!; currentAssetId = ''; currentShotSeconds = Number(/\|\s*(2|4|6|8|10)\s*s\s*\|/i.exec(line)?.[1]) || undefined; }
    else if (/^\s*#{1,2}\s+\S/.test(line) && !shotHeading.test(line)) { currentShotAssets = []; currentShotSeconds = undefined; }
    const assetMatch = assetHeading.exec(line);
    if (assetMatch) currentAssetId = assetMatch[1];
    const marker = fenceLine.exec(line);
    if (marker) {
      if (fence) {
        if (marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) { fence = undefined; activePrompt = undefined; }
        output.push(line);
        continue;
      }
      fence = { char: marker[1][0], length: marker[1].length };
      activePrompt = pendingPrompt;
      output.push(line);
      if (pendingPrompt) {
        let copyStartIndex = -1;
        const existingGateNames = new Set<string>();
        const promptLines: string[] = [];
        for (let lookahead = index + 1; lookahead < lines.length; lookahead++) {
          const end = fenceLine.exec(lines[lookahead]);
          if (end && end[1][0] === fence.char && end[1].length >= fence.length && !end[2].trim()) break;
          promptLines.push(lines[lookahead]);
          const gateName = /^\s*([A-Z][A-Z0-9_]+):/.exec(lines[lookahead])?.[1];
          if (gateName) existingGateNames.add(gateName);
          if (copyStartIndex < 0 && /\bCOPY START\b/i.test(lines[lookahead])) copyStartIndex = lookahead;
        }
        const gates = pendingPrompt === 'omni'
          ? [shotWardrobeMasterOnlyGate, omniMasterReferenceGate, omniPhysicalContinuityGate, omniVisualToneGate, omniSpeakerTurnGate, omniEmotionalCausalityLock, omniVideoIntegrityGate, omniOnePassDeliveryLock]
          : pendingPrompt === 'minimax' ? [minimaxVideoPromptGate]
          : pendingPrompt === 'storyboard'
            ? [shotWardrobeMasterOnlyGate, storyboardVerticalLayoutGate, storyboardVisualToneGate, storyboardSpeakerTurnGate, storyboardCharacterMasterGate]
            : pendingPrompt === 'character-master' ? [characterMasterFiveViewGate]
              : pendingPrompt === 'world-master' ? [currentAssetId.startsWith('CHAR_') ? characterMasterFiveViewGate : nanoWorldMasterGate]
                : pendingPrompt === 'asset-derivative' ? [nanoAssetDerivativeGate] : [shotWardrobeMasterOnlyGate, nanoMasterReferenceGate];
        missingGates = gates.filter(gate => !existingGateNames.has(gate.slice(0, gate.indexOf(':'))));
        const promptBody = promptLines.join('');
        let h3Seconds: number | undefined;
        if (pendingPrompt === 'minimax') {
          try { h3Seconds = plannedShotSeconds(promptBody, '', '') || currentShotSeconds || plannedMinimaxShotSeconds(promptBody, '', ''); }
          catch { h3Seconds = currentShotSeconds || 10; }
        }
        if ((pendingPrompt === 'omni' || pendingPrompt === 'minimax') && (pendingPrompt === 'minimax' ? h3Seconds : currentShotSeconds) && !/^\s*(?:DURATION(?:\s*&\s*FORMAT)?|DURASI|CLIP_DURATION)\s*:/im.test(promptBody)) {
          missingGates.unshift(`DURATION: ${pendingPrompt === 'minimax' ? h3Seconds : currentShotSeconds}s`);
        }
        if (pendingPrompt === 'minimax' && h3Seconds && !/\b\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s\b/i.test(promptBody)) {
          const first = h3Seconds === 2 ? 0.5 : h3Seconds === 10 ? 2 : 1;
          const last = h3Seconds === 2 ? 1.5 : h3Seconds === 10 ? 8 : h3Seconds - 1;
          const middle = /\bEXACT_LINE\s*:/i.test(promptBody) ? 'the named speaker delivers the exact line with natural articulation while the physical action develops' : 'the physical action and facial emotion develop';
          missingGates.push(`TIMELINE: 0-${first}s visible pre-acting; ${first}-${last}s ${middle}; ${last}-${h3Seconds}s immediate reaction and stable end state.`);
        }
        if (!['character-master', 'world-master', 'minimax'].includes(pendingPrompt) && !existingGateNames.has('MASTER_BINDING_MANIFEST_V2')) {
          const existingCharacterLines = new Set(promptLines.flatMap(item => { const match = /^\s*@(CHAR_[A-Z0-9_]+) \| (?:CANONICAL_MASTER_TEXT|CHARACTER_MASTER_VISUAL_ONLY):/.exec(item); return match ? [match[1]] : []; }));
          const manifestIds = [...currentShotAssets, ...(pendingPrompt === 'asset-derivative' && currentAssetId ? [currentAssetId] : []), ...assetIds(promptLines.join(''))].filter(id => !existingCharacterLines.has(id));
          const manifest = masterBindingManifest(manifestIds, masters, ['omni', 'minimax', 'storyboard', 'keyframe'].includes(pendingPrompt));
          if (manifest) missingGates.push(manifest);
        }
        if (missingGates.length) {
          gateAfterIndex = copyStartIndex >= 0 ? copyStartIndex : index;
          if (gateAfterIndex === index) output.push(`${missingGates.join('\n\n')}\n\n`);
        }
        pendingPrompt = undefined;
      }
      continue;
    }
    if (!fence) {
      if (omniHeading.test(line)) pendingPrompt = 'omni';
      else if (minimaxHeading.test(line)) pendingPrompt = 'minimax';
      else if (cleanStartFrameHeading.test(line)) pendingPrompt = 'keyframe';
      else if (storyboardHeading.test(line)) pendingPrompt = 'storyboard';
      else if (characterMasterHeading.test(line)) pendingPrompt = 'character-master';
      else if (worldMasterHeading.test(line)) pendingPrompt = 'world-master';
      else if (derivativeHeading.test(line)) pendingPrompt = 'asset-derivative';
      else if (keyframeHeading.test(line)) pendingPrompt = 'keyframe';
      else if (markdownHeading.test(line)) pendingPrompt = undefined;
    }
    const cleanLine = activePrompt === 'omni' ? sanitizeOmniAudioPrompt(line) : activePrompt === 'minimax' ? normalizeMinimaxOutputLine(line) : line;
    if (!cleanLine) continue;
    output.push(activePrompt && ['omni', 'minimax', 'storyboard', 'keyframe'].includes(activePrompt) ? normalizeShotWardrobeLine(cleanLine) : cleanLine);
    if (index === gateAfterIndex) output.push(`${missingGates.join('\n\n')}\n\n`);
  }
  return output.join('');
}

/** Compatibility name for callers that used the original Omni-only gate. */
export const enforceOmniPhysicalLocks = enforcePromptProductionLocks;
