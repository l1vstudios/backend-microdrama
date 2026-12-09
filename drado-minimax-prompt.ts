const masterId = /\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g;
const exactLine = /EXACT_LINE\s*:\s*["“]([^"”\n]+)["”]/i;
const speakerId = /\bSPEAKER(?:_ID)?\s*[:=]\s*@?(CHAR_[A-Z0-9_]+)/i;
const addresseeId = /\bADDRESSEE(?:_ID)?\s*[:=]\s*@?(CHAR_[A-Z0-9_]+)/i;
const voiceId = /VOICE_ID\s*:\s*([A-Z0-9_]+)/i;
type VisualReference = string | { id: string; role?: 'face' | 'body' };

/** Keep strong facial acting without letting scene prose override the speech delivery lock. */
export function normalizeMinimaxVocalAction(value: string): string {
  const positiveCue = (source: string, pattern: RegExp, replacement: string) => source.replace(pattern, (match, offset: number, original: string) => {
    const prefix = original.slice(Math.max(0, offset - 35), offset);
    return /\b(?:no|not|never|avoid|without|jangan|tidak)\s+(?:\w+\s+){0,2}$/i.test(prefix) ? match : replacement;
  });
  let clean = value;
  clean = positiveCue(clean, /\b(?:shouts?|shouting|yells?|yelling|roars?|roaring|screams?|screaming|barks?|barking|berteriak|membentak)\b(?:\s+with\s+[^:.;]+)?/gi, 'holds a tense jaw and intense gaze');
  clean = positiveCue(clean, /\b(?:trembling|shaky|quivering|booming|thundering)\s+(?:voice|delivery|intonation)\b/gi, 'visible emotion');
  clean = positiveCue(clean, /\b(?:eyes?|eyelids?)\s+(?:blink(?:s|ing)?|flutter(?:s|ing)?)\s+(?:rapidly|repeatedly|frantically|nervously|uncontrollably|fast)\b/gi, 'eyes remain steady');
  clean = positiveCue(clean, /\b(?:blinks|blinking|flutters|fluttering)\s+(?:rapidly|repeatedly|frantically|nervously|uncontrollably|fast)\b/gi, 'keeps a steady gaze');
  clean = positiveCue(clean, /\b(?:rapid|repeated|frantic|fast)\s+(?:eye\s+|eyelid\s+)?blink(?:s|ing)?\b/gi, 'steady eye movement');
  return clean.replace(/:\s*\./g, '.');
}

/** Punctuation guides H3 prosody; keep the spoken words while removing shout cues. */
export function naturalMinimaxSpokenLine(line: string): string {
  return line.replace(/[!?]+/g, marks => marks.includes('?') ? '?' : '.')
    .replace(/\.{2,}/g, '.');
}

function minimaxPronunciationCue(lines: string[]): string {
  return lines.some(line => /\byayasan\b/i.test(line)) ? ' Pronounce yayasan in three syllables: ya-ya-san.' : '';
}

function withoutPlanningRules(prompt: string): string {
  const withoutManifest = prompt.replace(/MASTER_BINDING_MANIFEST_V2:[\s\S]*?CONFLICT_POLICY:[^\n]*\n?/g, '');
  const productionField = /^\s*(?:(?:DURATION|DURASI|CAST|SCENE|ACTION|ACTION_BEATS|PRE_ACTING|REACTION|TIMELINE|VISUAL|START_STATE|END_STATE|PERFORMANCE|LINE_ID|SPEAKER(?:_ID)?|ADDRESSEE_ID|VOICE_ID|CAMERA|FRAMING|AUDIO|DELIVERY|REFERENCES?)\s*:|\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s\s*:)/i;
  let planningRule = false;
  return withoutManifest.split('\n').filter(line => {
    if (/^\s*MINIMAX_H3_VIDEO_LOCK_V[12]\s*:/i.test(line)) { planningRule = true; return false; }
    if (!planningRule) return true;
    if (!line.trim()) { planningRule = false; return false; }
    if (/CHAR_\*|EXACT_LINE\s*:\s*["“]\.\.\./i.test(line)) return false;
    if (productionField.test(line)) { planningRule = false; return true; }
    return false;
  }).join('\n');
}

export function normalizeMinimaxFramingLine(text: string): string {
  if (/^\s*(?:no|never|avoid|without)\b/i.test(text)) return text;
  if (/^\s*(?:CAMERA|FRAMING|SHOT)\s*:/i.test(text) && /\b(?:wide|long|distant|full[- ]body|full[- ]length|aerial|drone|extreme|pull\s*back|zoom\s*out)\b/i.test(text)) {
    return 'CAMERA: Eye-level medium shot holds the same visible actor faces.\n';
  }
  return text
    .replace(/\b(?:extreme\s+close[- ]up|close[- ]up|wide|long|distant|full[- ]body|full[- ]length|establishing|aerial|drone)\s+(?:shot|view|angle|framing)\b/gi, 'medium shot')
    .replace(/\b(?:extreme\s+close[- ]up|close[- ]up|wide|long|distant|full[- ]body|full[- ]length)\b(?=\s*(?:of|on|from|toward))/gi, 'medium shot')
    .replace(/\bmedium\s+medium\s+shot\b/gi, 'medium shot');
}

export function minimaxShotMasterIds(prompt: string): string[] {
  const clean = withoutPlanningRules(prompt);
  return [...new Set(clean.match(masterId) || [])].filter(id => !/^(?:CHAR|LOC|PROP)_(?:ID|NAMA|NAME|OWNER|STATE)$/.test(id));
}

/** A shot's CAST is authoritative; unrelated masters mentioned elsewhere are not sent. */
export function minimaxVisibleCharacterIds(prompt: string): string[] {
  const clean = withoutPlanningRules(prompt);
  const cast = /^\s*CAST\s*:\s*([^\n]+)/im.exec(clean)?.[1];
  const source = cast && /\bCHAR_[A-Z0-9_]+\b/.test(cast) ? cast : clean;
  return [...new Set((source.match(/\bCHAR_[A-Z0-9_]+\b/g) || []))]
    .filter(id => !/^CHAR_(?:ID|NAMA|NAME|OWNER|STATE)$/.test(id));
}

/** A clean scene is optional; without it Picture 1 starts with the first character master. */
export function compileMinimaxFirstFramePrompt(raw: string, seconds: number, characterReferences: string[] = [], hasFirstFrame = true): string {
  const clean = withoutPlanningRules(raw).replace(/```[^\n]*|~~~[^\n]*/g, '').replace(/\r/g, '');
  const cast = minimaxShotMasterIds(clean).filter(id => id.startsWith('CHAR_'));
  const name = (id: string) => id.replace(/^CHAR_/, '').replace(/_\d+$/, '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
  const dialogue: Array<{ speaker: string; addressee?: string; line: string }> = [];
  const preActing: string[] = [];
  const actions: string[] = [];
  let speaker = '';
  let addressee = '';
  for (const original of clean.split('\n')) {
    const line = original.trim();
    if (!line || /^(?:#{1,6}\s|={3,}|COPY\s+(?:START|END)|STORYBOARD_ID|MASTER_|REFERENCE|CAST\s*:|OUTPUT|FORMAT|DURATION|DURASI|STATUS|PICTURE|SUBTITLE|BACKSOUND|NO_|TEXT[- ]TO[- ]VIDEO MODE)/i.test(line)) continue;
    if (/\bLINE_ID\s*:/i.test(line)) { speaker = ''; addressee = ''; }
    const foundSpeaker = speakerId.exec(line)?.[1];
    if (foundSpeaker) speaker = foundSpeaker;
    const foundAddressee = addresseeId.exec(line)?.[1];
    if (foundAddressee && cast.includes(foundAddressee)) addressee = foundAddressee;
    const spoken = exactLine.exec(line);
    if (spoken) {
      if (!speaker || !(characterReferences.length ? characterReferences : cast).includes(speaker)) throw new Error('Setiap EXACT_LINE MiniMax perlu SPEAKER_ID CHAR_* yang muncul dalam shot.');
      if (!dialogue.some(item => item.speaker === speaker && item.line === spoken[1])) dialogue.push({ speaker, addressee: addressee || (cast.length === 2 ? cast.find(id => id !== speaker) : undefined), line: spoken[1].trim() });
      speaker = ''; addressee = '';
      continue;
    }
    if (/\bLINE_ID\b/i.test(line)) continue;
    if (/^(?:LINE_ID|SPEAKER(?:_ID)?|VOICE_ID|ADDRESSEE_ID|AUDIO_EVENT|SPEAKER_LOCK|MOUTH_LOCK|DIALOGUE\s*\/\s*LIP-SYNC LOCK|SINGLE-PASS DIALOGUE AUDIO LOCK|COLOR\s*&\s*TONE|LIGHTING|CANONICAL|PERFORMANCE\s*\+\s*EMOTION\s+LOCK)/i.test(line)) continue;
    if (/^SCENE\s*:\s*(?:SPEAKER(?:_ID)?|ADDRESSEE_ID|EXACT_LINE)\s*:/i.test(line)) continue;
    if (/\b(?:storyboard|five.panel|grid|collage|split.screen|subtitle|caption|background music|backsound|master sheet|reference sheet|panel [1-5])\b/i.test(line)) continue;
    // The uploaded image, not a possibly stale written camera plan, defines the angle.
    if (/^(?:CAMERA|FRAMING|OTS_COVERAGE|SCENE-SPECIFIC CAMERA COVERAGE|SHOT SIZE)\s*:/i.test(line)) continue;
    const isPreActing = /^PRE_ACTING\s*:/i.test(line);
    const isAction = /^(?:ACTION|ACTION_BEATS|REACTION|SCENE|SHOT|START_STATE|END_STATE|VISUAL|TIMELINE|PRE_ACTING)\s*:/i.test(line) || /^\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s\s*:/i.test(line) || /@?\bCHAR_[A-Z0-9_]+\b/.test(line);
    if (!isAction) continue;
    const action = normalizeMinimaxVocalAction(line.replace(/^(?:ACTION|ACTION_BEATS|REACTION|SCENE|SHOT|START_STATE|END_STATE|VISUAL|TIMELINE|PRE_ACTING)\s*:\s*/i, '')
      .replace(/\b\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*(?:s|sec|seconds?|detik)\s*:?/gi, '')
      .replace(/\bLINE_ID\s*[: ]\s*[A-Z0-9_]+\s*:?\s*["“][^"”\n]+["”]/gi, '')
      .replace(/["“][^"”\n]+["”]/g, '')
      .replace(/@?\bCHAR_[A-Z0-9_]+\b/g, id => name(id.replace(/^@/, '')))
      .replace(/@?\b(?:LOC|PROP)_[A-Z0-9_]+\b/g, id => id.replace(/^@?(?:LOC|PROP)_/, '').replace(/_\d+$/, '').replace(/_/g, ' ').toLowerCase())
      .replace(/\s+/g, ' ').trim());
    if (!action || /\b(?:wide shot|aerial|pull back|zoom out|distant view|full.body)\b/i.test(action)) continue;
    if (isPreActing) preActing.push(action);
    else actions.push(action);
  }
  if (!actions.length && !preActing.length && dialogue.length) preActing.push(`${name(dialogue[0].speaker)} takes a brief natural breath before speaking`);
  if (!actions.length && !preActing.length) throw new Error('Prompt MiniMax perlu aksi fisik yang jelas.');
  if (dialogue.length > (seconds >= 8 ? 3 : 2)) throw new Error(`Terlalu banyak dialog untuk ${seconds} detik.`);
  const wordCount = dialogue.reduce((total, item) => total + item.line.split(/\s+/).filter(Boolean).length, 0);
  if (wordCount > Math.max(3, Math.floor((seconds - 1) * 3))) throw new Error(`Dialog ${wordCount} kata terlalu panjang untuk ${seconds} detik dengan pre-acting dan reaksi. Pilih durasi lebih panjang atau ringkas dialog.`);
  const uniqueSpeakers = [...new Set(dialogue.map(item => item.speaker))];
  const subject = (id: string) => characterReferences.includes(id) ? `<Subject ${characterReferences.indexOf(id) + 1}>` : name(id);
  let speechStart = seconds === 2 ? 0.2 : 0.4;
  const speech = dialogue.map(({ speaker: id, line }) => {
    const words = line.split(/\s+/).filter(Boolean).length;
    const speechEnd = Math.min(seconds - 0.2, speechStart + words / 2.8);
    const timing = `${speechStart.toFixed(1)}-${speechEnd.toFixed(1)}s`;
    speechStart = Math.min(seconds - 0.2, speechEnd + 0.2);
    return `${subject(id)} (S${uniqueSpeakers.indexOf(id) + 1}) looks at the listener and says exactly once <d>[Indonesian] ${naturalMinimaxSpokenLine(line)}</d>. Only ${subject(id)} lip-syncs; the others stay silent. Speech ${timing}.`;
  }).join(' ');
  const brief = (text: string, max: number) => {
    if (text.length <= max) return text.replace(/[.,;:\s]+$/, '');
    const cut = text.slice(0, max);
    const boundary = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf(','), cut.lastIndexOf(';'), cut.lastIndexOf(':'));
    return (boundary >= max * 0.45 ? cut.slice(0, boundary) : cut.replace(/\s+\S*$/, '')).trim();
  };
  const physicalAction = actions.find(action => /\b(?:lifts?|leans?|turns?|reaches?|touches?|moves?|steps?|walks?|sits?|stands?|grabs?|pulls?|pushes?|nods?|shakes?|places?|takes?|breathes?|inhales?|exhales?|mengambil|berjalan|menoleh|meraih|menarik)\b/i.test(action)) || actions[0];
  const finalAction = actions.at(-1);
  const firstPreActing = preActing[0]?.replace(/^Opening frame (?:holds?|held)[^;]*;\s*/i, '');
  const closingAction = finalAction?.replace(/^Post-line reaction hold;\s*/i, '');
  const beat = [firstPreActing && brief(firstPreActing, 65), physicalAction && brief(physicalAction, 90), closingAction && finalAction !== physicalAction && !/\b(?:down|floor|desk|table)\b/i.test(closingAction) && brief(closingAction, 75)].filter(Boolean).join('. ');
  const gaze = [...new Set(dialogue.filter(item => item.addressee).map(item => `${subject(item.speaker)} looks at ${subject(item.addressee!)} through the line; ${subject(item.addressee!)} looks back toward the speaker, away from the lens.`))].join(' ');
  const sourceSeconds = Math.max(4, seconds);
  const shortEdit = seconds === 2 ? ' Finish all speech and action by 2.0s; the edit takes only the first 2 seconds.' : '';
  const delivery = speech ? `Native Indonesian; natural Jakarta pronunciation, clear vowels and consonants. Read each word as written without changing vowels.${minimaxPronunciationCue(dialogue.map(item => item.line))} Normal pace, steady pitch. Precise lip sync; no foreign accent, yelling or stretched syllables.` : 'No dialogue.';
  const offset = hasFirstFrame ? 2 : 1;
  const faceDefinitions = characterReferences.map((id, index) => `${subject(id)} is ${name(id)} from <Picture ${index + offset}>.`).join('\n');
  const definitions = [hasFirstFrame ? '<Picture 1> is the opening frame of [Shot 1].' : '', faceDefinitions].filter(Boolean).join('\n');
  const retention = [
    hasFirstFrame ? '<Picture 1> ([Shot 1] opening frame): fully_preserved - opening composition, blocking, environment, wardrobe and lighting. Camera movement begins from this composition.' : '',
    ...characterReferences.map((id, index) => `${subject(id)}: fully_preserved - facial identity and hair from <Picture ${index + offset}>; ignore master-sheet panels, poses and backgrounds.`),
    'Keep faces, wardrobe and object count consistent through the shot; no morphing or duplicate people or props.',
  ].filter(Boolean).join('\n');
  const framing = hasFirstFrame ? 'Begin in the medium or medium-close composition of <Picture 1>.' : 'Compose an eye-level medium or medium-close shot from the character references.';
  const camera = 'Subtle handheld sway and short motivated tracking follow the actors; keep faces readable and eyelines consistent, with no wide shot, cuts or zoom.';
  return `subject_definitions:\n${definitions}\n\nsummary:\n[${hasFirstFrame ? 'keyframe completion + reference generation' : 'reference generation'}] ${sourceSeconds}s vertical photorealistic Indonesian drama.${shortEdit}\n\nretention_analysis:\n${retention}\n\ndetailed_description:\n[Shot 1] ${framing} ${camera} ${beat}. ${gaze} ${speech} ${delivery} Steady eyes; no rapid flutter. Natural reactions and cinematic practical lighting. No distorted faces, subtitles, captions or visible text.\n\noverall_soundscape:\n${speech ? 'Natural ambience, subtle breathing and the specified dialogue only.' : 'Natural ambience only.'}\n\nnon_diegetic_music:\nN/A`;
}

/** Keep the H3 payload focused on a physical shot and unambiguous speech ownership. */
export function compileMinimaxVideoPrompt(raw: string, references: VisualReference[], seconds: number): string {
  let clean = withoutPlanningRules(raw);
  clean = clean.replace(/```[^\n]*|~~~[^\n]*/g, '').replace(/\r/g, '');
  const scene: string[] = [];
  const timeline: string[] = [];
  const performance: string[] = [];
  const dialogue: Array<{ speaker: string; voice?: string; line: string }> = [];
  const pictureRefs = references.map(reference => typeof reference === 'string' ? { id: reference } : reference);
  const referenceIds = [...new Set(pictureRefs.map(reference => reference.id))];
  let currentSpeaker = '';
  let currentVoice = '';
  let appearance = '';
  for (const source of clean.split('\n')) {
    const line = source.trim();
    if (!line || /^(?:#{1,6}\s|={3,}|MINIMAX_H3_VIDEO_LOCK_V1:|MASTER_BINDING_MANIFEST_V2:)/i.test(line)) continue;
    if (/\bLINE_ID\s*:/i.test(line)) { currentSpeaker = ''; currentVoice = ''; }
    const speaker = speakerId.exec(line)?.[1];
    if (speaker) currentSpeaker = speaker;
    const voice = voiceId.exec(line)?.[1];
    if (voice) currentVoice = voice;
    const spoken = exactLine.exec(line);
    if (spoken) {
      if (!currentSpeaker || !referenceIds.includes(currentSpeaker)) throw new Error('Dialog MiniMax harus memiliki SPEAKER_ID CHAR_* dengan gambar master yang tersedia.');
      if (!dialogue.some(item => item.speaker === currentSpeaker && item.line === spoken[1])) dialogue.push({ speaker: currentSpeaker, ...(currentVoice ? { voice: currentVoice } : {}), line: spoken[1].trim() });
      currentSpeaker = ''; currentVoice = '';
      continue;
    }
    if (/^CANONICAL APPEARANCE LOCK\s*:/i.test(line)) {
      if (!/\b(?:regardless|despite|instead of|replace|override|even if)\b/i.test(line)) appearance = line.replace(/^CANONICAL APPEARANCE LOCK\s*:\s*/i, '');
      continue;
    }
    if (/\b(?:storyboard|five.panel|panel [1-5]|grid|collage|split.screen|subtitle|caption|background music|backsound|clean.start.frame|clean.opening.frame|start.frame|opening.frame|frame awal|first attached image)\b/i.test(line)) continue;
    if (/^(?:LINE_ID|SPEAKER_ID|SPEAKER|VOICE_ID|ADDRESSEE_ID|STORYBOARD_ID|OUTPUT|FORMAT|DURATION|DURASI|REFERENCE|PICTURE|AUDIO_EVENT|SPEAKER_LOCK|MOUTH_LOCK|NO_|LOCK_|STATUS|MASTER_|DIALOGUE\s*\/\s*LIP-SYNC LOCK)[\w\s-]*:/i.test(line) || /^@(?:CHAR|LOC|PROP)_[A-Z0-9_]+\s*\|/.test(line) || /^TEXT[- ]TO[- ]VIDEO MODE\b/i.test(line)) continue;
    if (/["“][^"”\n]+["”]/.test(line) && /\b(?:says?|speaks?|berkata|mengatakan|ucap)\b/i.test(line)) throw new Error('Dialog MiniMax harus ditulis sebagai SPEAKER_ID: CHAR_* | EXACT_LINE: "...".');
    const action = line.replace(/^(?:ACTION|CAMERA|SCENE|SHOT|START_STATE|END_STATE|VISUAL|TIMELINE|PERFORMANCE\s*\+\s*EMOTION\s+LOCK)\s*:\s*/i, '').replace(/\s+/g, ' ');
    if (!action) continue;
    if (/^TIMELINE\s*:/i.test(line)) timeline.push(action);
    else if (/^PERFORMANCE\s*\+\s*EMOTION\s+LOCK\s*:/i.test(line)) performance.push(action);
    else scene.push(action);
  }
  const maxTurns = seconds >= 10 ? 3 : 2;
  if (dialogue.length > maxTurns) throw new Error(`Prompt MiniMax memuat ${dialogue.length} dialog; batasi maksimal ${maxTurns} giliran bicara dalam ${seconds} detik.`);
  if (!scene.length && !timeline.length) throw new Error('Prompt MiniMax perlu aksi adegan fisik yang singkat, bukan instruksi storyboard.');
  const subject = (id: string) => `<Subject ${referenceIds.indexOf(id) + 1}>`;
  const definitions = referenceIds.map(id => {
    const pictures = pictureRefs.flatMap((reference, index) => reference.id === id ? [`<Picture ${index + 1}>${reference.role ? ` (${reference.role === 'face' ? 'face' : 'full body'})` : ''}`] : []);
    const kind = id.startsWith('CHAR_') ? 'person' : id.startsWith('LOC_') ? 'location' : 'prop';
    return `${subject(id)} is ${kind} ${id} from ${pictures.join(' and ')}; preserve the exact ${kind === 'person' ? 'face, hair, build and wardrobe' : 'visual appearance'} shown there.`;
  }).join('\n');
  const describe = (text: string) => text.replace(/@?\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g, match => {
    const id = match.replace(/^@/, '');
    return referenceIds.includes(id) ? subject(id) : match;
  });
  const allAction = [...scene, ...timeline, ...performance].join(' ');
  const action = describe((allAction.length > 640 ? allAction.slice(0, 640).replace(/\s+\S*$/, '') : allAction).trim());
  const speech = dialogue.length ? dialogue.map(({ speaker, voice, line }, index) => `${subject(speaker)} (S${index + 1})${voice ? `, stable voice ${voice},` : ''} says <d>[Indonesian] ${line}</d>. Only ${subject(speaker)} lip-syncs; the others stay silent.`).join(' ') : 'No speech; everyone stays silent.';
  return `subject_definitions:\n${definitions}\nsummary:\n[reference generation] One continuous ${seconds}-second vertical 9:16 live-action shot using only these master references.\nretention_analysis:\n${referenceIds.map(id => `${subject(id)}: fully_preserved - keep its reference identity and appearance.`).join('\n')}\ndetailed_description:\n[Shot 1] ${action}${appearance ? ` ${describe(appearance)}` : ''} ${speech}${minimaxPronunciationCue(dialogue.map(item => item.line))} Clean live-action footage with no subtitles, captions, titles, or text overlays in any frame.\noverall_soundscape:\nOnly specified dialogue and natural synchronized sounds; no narration.\nnon_diegetic_music:\nN/A`;
}
