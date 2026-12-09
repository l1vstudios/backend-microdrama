/** Compile a detailed DRADO shot into a compact provider instruction.
 * The saved director plan remains the source of truth; this module never edits it.
 */
export type VideoPromptMode = 'LEGACY' | 'ORGANIC';

export function videoPromptMode(value?: string): VideoPromptMode {
  return value?.trim().toUpperCase() === 'ORGANIC' ? 'ORGANIC' : 'LEGACY';
}

export type OrganicVideoInput = {
  prompt: string;
  duration: number;
  aspectRatio: string;
  storyboard: boolean;
  visualStyle?: 'photoreal' | 'anime' | 'fantasy';
  referenceIds?: string[];
  storyboardId?: string;
};

export type OrganicVideoResult = { prompt: string; valid: boolean; reason?: string };

// These are DRADO's reusable instructions, not shot-specific creative decisions.
// The replacement below carries their production meaning once, in plain language.
const removableGate = /^(?:SHOT_WARDROBE_MASTER_ONLY_LOCK_V1|OMNI_MASTER_REFERENCE_LOCK_V1|OMNI_PHYSICAL_CONTINUITY_GATE_V2|OMNI_VISUAL_TONE_COLOR_LOCK_V\d+|OMNI_SPEAKER_TURN_LOCK_V1|OMNI_EMOTIONAL_CAUSALITY_LOCK_V1|OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1|OMNI_ONE_PASS_DELIVERY_LOCK_V1):/i;
const manifest = /^MASTER_BINDING_MANIFEST_V2:/i;
const internalManifestLine = /^(?:SOURCE_POLICY|CONFLICT_POLICY):/i;
const characterManifestLine = /^@CHAR_[A-Z0-9_]+\s*\|\s*CHARACTER_MASTER_VISUAL_ONLY:/i;
const genericLockLine = /^MASTER_SOURCE_PER_CHARACTER:/i;
const technicalHeading = /^(?:COPY START|COPY END|OMNI FLASH\s*[—–:-]\s*VIDEO PROMPT|```|~~~)/i;
const assetIdPattern = /\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g;
const storyboardPattern = /\bSTORYBOARD_EP\d+_C\d+_01\b/g;
const dialoguePattern = /(?:EXACT_LINE|DIALOGUE|DIALOG|UCAPAN)\s*:\s*(.+)/i;
const criticalTime = /\b(?:LINE_ID|SPEAKER_ID|VOICE_ID|EXACT_LINE|DIALOGUE|DIALOG|CUT|CONTACT|TOUCH(?:ES|ED)?|PRESS(?:ES|ED)?|GRAB(?:S|BED)?|PICK(?:S|ED)?|HOLD(?:S|ING)?|RELEASE(?:S|D)?|REACH(?:ES|ED)?|BEND(?:S|ING)?|SIT(?:S|TING)?|SPEAK(?:S|ING)?|SAY(?:S|ING)?|TRANSFORM(?:S|ED)?|CHANGES? INTO|AFTER|BEFORE|SYNCHRON|SFX|HAND)\b/i;
const cameraLabel = /^(?:(?:SCENE|SCENE-SPECIFIC CAMERA COVERAGE|DIALOGUE COVERAGE LOCK|ANGLE CONTINUITY LEDGER|SETTING|CAMERA(?:_POSITION|_MARK|_ANGLE|_MOVEMENT|_MOVE)?|SHOT SIZE|LENS|FOCUS|DEPTH OF FIELD|LIGHTING|COLOR & TONE|VISUAL INTENT|LOCATION):|Angle\s+\d+:|Viewpoint-only changes;)/i;
const continuityLabel = /^(?:START_STATE|END_STATE|INHERITED_PHYSICAL_STATE|CONTINUITY SOURCE|CONTINUITY|SPATIAL ANCHOR|BLOCKING|EYELINE|AXIS|PROP|HAND|OBJECT_STATE|WARDROBE|PHYSICAL_STATE|TRANSFORMATION|TARGET_STATE|@(?:CHAR|LOC|PROP)_[A-Z0-9_]+\s*\|)/i;
const audioLabel = /^(?:(?:-\s*)?(?:AUDIO|AMBIENCE|SOUND|SFX|MUSIC|LINE_ID|SPEAKER_ID|VOICE_ID|ADDRESSEE_ID|EXACT_LINE|DIALOGUE|DIALOG|SPEAKER:)|-\s*S\d+_L\d+\b)/i;
const actingLine = /^(?:@CHAR_[A-Z0-9_]+|[A-Z][a-z]+|She|He|They)\s+(?:looks?|lowers?|raises?|draws?|takes?|turns?|walks?|steps?|shakes?|nods?|breathes?|hesitates?|gathers?|pauses?|struggles?|holds?|reacts?|leans?|sits?|stands?|reaches?|presses?)\b/i;

const ids = (value: string) => [...new Set((value.match(assetIdPattern) || []).filter(id => !/^(?:CHAR|LOC|PROP)_(?:ID|NAMA|NAME|OWNER|STATE)$/.test(id)))];
const boards = (value: string) => [...new Set(value.match(storyboardPattern) || [])];
const words = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;
const tidy = (value: string) => value.replace(/\s+/g, ' ').trim();
const displayLine = (value: string) => value.replace(/^(?:SCENE-SPECIFIC CAMERA COVERAGE|DIALOGUE COVERAGE LOCK|PERFORMANCE \+ EMOTION LOCK|ANGLE CONTINUITY LEDGER|SPATIAL ANCHOR \+ NO TELEPORT LOCK):\s*/i, '');

function sourceLines(prompt: string, duration: number): string[] {
  const lines = prompt.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  let skippingGate = false;
  let inManifest = false;
  let skipGenericParagraph = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (skipGenericParagraph && line) {
      const generic = /^Do not recolor, replace, darken, lighten, or mix master wardrobe items\./i.test(line);
      skipGenericParagraph = false;
      if (generic) continue;
    }
    if (removableGate.test(line)) { skippingGate = true; inManifest = false; continue; }
    if (manifest.test(line)) { skippingGate = false; inManifest = true; continue; }
    if (!line) { skippingGate = false; inManifest = false; continue; }
    if (skippingGate) continue;
    // Master-sheet prose is internal asset documentation. Its named visual binding
    // survives through MASTER REFERENCES and the compact world lock below.
    if (inManifest && (internalManifestLine.test(line) || characterManifestLine.test(line) || /^@(?:LOC|PROP)_[A-Z0-9_]+\s*\|\s*CANONICAL_MASTER_TEXT:/i.test(line))) continue;
    if (technicalHeading.test(line) || genericLockLine.test(line)) continue;
    if (/^(?:MUSIC|SFX|BACKSOUND|SCORE)\s*:/i.test(line) || /^AUDIO\s*:/i.test(line) && /\b(?:music|musik|backsound|score|sting|stinger|whoosh|sfx)\b/i.test(line)) continue;
    if (/^REFERENCES:\s*@/i.test(line) || /^MODE:\s*one\s+\d+\s*s\s+vertical\b/i.test(line) || /^DIALOGUE\s*\/\s*LIP-SYNC LOCK:\s*DIALOGUE_EVENT_LEDGER:\s*$/i.test(line) || /^TIMELINE:\s*$/i.test(line) || /^Single-pass audio lock, no duplicates\. Nonspeakers silent\.$/i.test(line)) continue;
    if (/^(?:NO SUBTITLE\s*\/\s*TITLE\s*\/\s*STORYBOARD TEXT LEAKAGE LOCK|CANONICAL COMPLIANCE & CONTINUITY):/i.test(line)) continue;
    if (/^ABSOLUTE NEGATIVE CONSTRAINTS:/i.test(line)) { skipGenericParagraph = true; continue; }
    if (/^PERFORMANCE \+ EMOTION LOCK:/i.test(line) || /^Professional Indonesian live-action drama acting\./i.test(line)) continue;
    if (/^SPATIAL ANCHOR \+ NO TELEPORT LOCK:\s*$/i.test(line)) continue;
    if (/^ANGLE CONTINUITY LEDGER:/i.test(line)) continue;
    if (/^AUDIO_EVENT_LEDGER:\s*$/i.test(line)) continue;
    if (/^WARDROBE_SOURCE:\s*@CHAR_/i.test(line) && /\bexact master wardrobe\b/i.test(line)) continue;
    if (/^DIALOGUE COVERAGE LOCK:/i.test(line) && /\bSCENE-SPECIFIC CAMERA COVERAGE:/i.test(prompt) && /\bFOREGROUND_BLUR_SUBJECT:/i.test(prompt) && /\bCAMERA_AXIS_LOCK:/i.test(prompt)) continue;
    if (/^CANONICAL CONTINUITY LOCK:/i.test(line) && !ids(line).length && !/\b(?:left|right|north|south|east|west|seated|standing|holds?|contact)\b/i.test(line)) continue;
    const durationLine = /^(?:DURATION|DURASI|CLIP_DURATION):\s*(\d+)\s*(?:s|seconds|detik)?\s*$/i.exec(line);
    if (durationLine && Number(durationLine[1]) === duration) continue;
    const timed = /^\s*(?:\[?\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*s?\]?|\d+(?:\.\d+)?s)\s*[:—–-]\s*(.+)$/i.exec(line);
    if (timed) {
      // The dialogue ledger retains exact text and speech windows. The timeline
      // contributes performance and editorial continuity without restating lines.
      const performance = timed[1].replace(/\bdeliv(?:ers|ering)\s+S\d+_L\d+\s*:\s*["“][^"”]+["”]/gi, 'speaks');
      kept.push(performance);
      continue;
    }
    // The world master description is authoritative. Keep it verbatim when present.
    kept.push(line);
  }
  return kept;
}

function joinPerformance(lines: string[]): string {
  const result: string[] = [];
  let flow: string[] = [];
  const flush = () => {
    if (flow.length) {
      const clauses = flow.map((part, index) => (index ? part.replace(/^(She|He|They|Her|His|Their)\b/, word => word.toLowerCase()) : part).replace(/[.。]$/, ''));
      result.push(clauses.length === 1 ? `${clauses[0]}.` : clauses.length === 2 ? `${clauses[0]} and ${clauses[1]}.` : `${clauses.slice(0, -1).join(', ')}, and ${clauses.at(-1)}.`);
    }
    flow = [];
  };
  for (const line of lines) {
    // A time marker on dialogue, contact, transformation or a cut is causal data.
    const timed = /^\s*(?:\[?\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*s?\]?|\d+(?:\.\d+)?s)\s*[:—–-]\s*(.+)$/i.exec(line);
    if (timed && !criticalTime.test(timed[1]) || !timed && actingLine.test(line) && !criticalTime.test(line)) {
      flow.push(tidy(timed ? timed[1] : line));
      continue;
    }
    flush();
    result.push(line);
  }
  flush();
  return result.join(' ');
}

function protectedContent(source: OrganicVideoInput, output: string, retainedLines: string[]): string | undefined {
  const original = source.prompt;
  const expectedIds = [...new Set([...ids(original), ...(source.referenceIds || [])])];
  for (const id of expectedIds) if (!output.includes(id)) return `Missing master reference ${id}`;
  const expectedBoards = [...new Set([...boards(original), ...(source.storyboardId ? [source.storyboardId] : [])])];
  for (const id of expectedBoards) if (!output.includes(id)) return `Missing storyboard reference ${id}`;
  if (!output.includes(`${source.duration}s`) || !output.includes(source.aspectRatio)) return 'Duration or format changed';
  const semanticText = (line: string) => {
    // Non-timed lines must survive exactly. Timed action lines may lose only their time marker.
    const timed = /^\s*(?:\[?\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*s?\]?|\d+(?:\.\d+)?s)\s*[:—–-]\s*(.+)$/i.exec(line);
    return displayLine(timed && !criticalTime.test(timed[1]) ? tidy(timed[1]).replace(/[.。]$/, '') : actingLine.test(line) && !criticalTime.test(line) ? line.replace(/[.。]$/, '') : line);
  };
  for (const line of retainedLines) {
    const expected = semanticText(line);
    if (!output.toLowerCase().includes(expected.toLowerCase())) return `Lost shot detail: ${line.slice(0, 70)}`;
  }
  for (const ordered of [retainedLines.filter(line => audioLabel.test(line)), retainedLines.filter(line => !audioLabel.test(line) && !continuityLabel.test(line) && !cameraLabel.test(line))]) {
    let position = 0;
    for (const line of ordered) {
      const expected = semanticText(line).toLowerCase();
      const index = output.toLowerCase().indexOf(expected, position);
      if (index < 0) return `Action or speaker order changed near: ${line.slice(0, 70)}`;
      position = index + expected.length;
    }
  }
  const dialogue = [...retainedLines.join('\n').matchAll(new RegExp(dialoguePattern, 'gi'))].map(match => match[1].trim());
  for (const line of dialogue) if (!output.includes(line)) return 'Approved dialogue changed';
  return undefined;
}

export function compileOrganicVideoPrompt(input: OrganicVideoInput): OrganicVideoResult {
  if (!input.prompt.trim() || !Number.isFinite(input.duration) || input.duration <= 0 || !input.aspectRatio.trim()) {
    return { prompt: input.prompt, valid: false, reason: 'Incomplete shot input' };
  }
  const declaredDurations = [...input.prompt.matchAll(/\b(?:DURATION|DURASI|CLIP_DURATION)\s*:\s*(\d+)\s*(?:s|seconds|detik)?\b/gi)].map(match => Number(match[1]));
  if (declaredDurations.some(duration => duration !== input.duration)) {
    return { prompt: input.prompt, valid: false, reason: 'Conflicting approved duration' };
  }
  if (/^DURATION & FORMAT:/i.test(input.prompt.trim()) && /\n\s*MASTER REFERENCES:/i.test(input.prompt) && /\n\s*CONTINUOUS PERFORMANCE:/i.test(input.prompt) && /\n\s*AUDIO & OUTPUT:/i.test(input.prompt)) {
    const required = [...new Set([...(input.referenceIds || []), ...(input.storyboardId ? [input.storyboardId] : [])])];
    if (input.prompt.includes(`${input.duration}s`) && input.prompt.includes(input.aspectRatio) && required.every(id => input.prompt.includes(id))) {
      return { prompt: input.prompt, valid: true };
    }
  }
  const lines = sourceLines(input.prompt, input.duration);
  const scene: string[] = [];
  const continuity: string[] = [];
  const audio: string[] = [];
  const performance: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    // Only identical generic instructions can be deduplicated. Never dedupe dialogue or actions.
    if (seen.has(line) && /^(?:OUTPUT_ASPECT_RATIO|VISUAL STYLE|CLEAN_VIDEO_FRAME):/i.test(line)) continue;
    seen.add(line);
    if (cameraLabel.test(line)) scene.push(displayLine(line));
    else if (audioLabel.test(line)) audio.push(displayLine(line));
    else if (continuityLabel.test(line)) continuity.push(displayLine(line));
    else performance.push(displayLine(line));
  }
  const allIds = [...new Set([...ids(input.prompt), ...(input.referenceIds || [])])];
  const characters = allIds.filter(id => id.startsWith('CHAR_'));
  const world = allIds.filter(id => !id.startsWith('CHAR_'));
  const boardIds = [...new Set([...boards(input.prompt), ...(input.storyboardId ? [input.storyboardId] : [])])];
  const refs = [characters.map(id => `@${id}`).join(', '), world.map(id => `@${id}`).join(', '), boardIds.join(', ')].filter(Boolean).join('; ');
  const wardrobe = characters.length ? `Preserve each ${characters.map(id => `@${id}`).join(', ')} approved master image identity, face, skin, body, hair and exact wardrobe: type, color, material, pattern, sleeves, layers, footwear and accessories. Only scripted changes apply.` : '';
  const board = input.storyboard ? 'Storyboard panels are chronological keyframes of one continuous shot; use only scripted cuts.' : 'The attached image is the opening frame.';
  const style = input.visualStyle === 'anime' ? 'continuous 2D cinematic anime animation' : input.visualStyle === 'fantasy' ? 'continuous cinematic fantasy illustration' : 'live-action photorealistic cinema';
  const optics = input.visualStyle === 'anime' || input.visualStyle === 'fantasy' ? 'Keep the approved illustrated depth and continuous motion.' : 'Use natural optical depth and motion blur.';
  const sections = [
    `DURATION & FORMAT: ${input.duration}s, ${input.aspectRatio}, ${style}.`,
    refs ? `MASTER REFERENCES: ${refs}. Match the attached shot image to these approved masters.` : '',
    `SCENE & CAMERA: ${[...scene, board, optics, 'Track the subject through purposeful action. If an angle change to another character is scripted, push in to the origin character’s readable facial expression, finish the line or reaction, then switch on the same side of the 180-degree axis without moving either character’s world position. No static dead air.'].join(' ')}`,
    `CONTINUOUS PERFORMANCE: ${joinPerformance(performance)} For every LINE_ID, show its immediate trigger, the speaker's specific intention, and one causally motivated breath, gaze, jaw, hand or weight shift before the first word. Let the face and voice change through the line; finish the last phoneme at a natural Indonesian pace before the listener reacts. Do not repeat the same generic inhale for every line or rush speech to fit the clock. Carry emotional residue into the next beat.`,
    `ESSENTIAL CONTINUITY: ${[wardrobe, ...continuity, 'Preserve approved location and prop masters, actor marks, camera axis, hands, prop owner and previous end-state. Only the scripted target transforms. Exactly one body and one face per named character at every instant; a storyboard panel, OTS shoulder, reflection or alternate framing never spawns another person. No duplicate cast, extra mouths, unexplained extras or teleporting.'].filter(Boolean).join(' ')}`,
    `AUDIO & OUTPUT: ${[...audio, 'Each LINE_ID once by its assigned speaker; no ad-lib or listener lip-sync. Only those dialogue lines and quiet natural location ambience. No background music, score, backsound, designed SFX, object sound effect, jump-scare stinger, impact hit, whoosh, transition sound or offscreen surprise sound. Clean full frame: no subtitles, titles, watermark, storyboard panels, labels, timecode or overlays.'].join(' ')}`,
  ].filter(Boolean).join('\n\n');
  const reason = protectedContent(input, sections, lines);
  // Do not impose a hard word limit: a dense approved shot may need more text.
  return reason ? { prompt: input.prompt, valid: false, reason } : { prompt: sections, valid: true };
}

export const videoPromptWordCount = words;
