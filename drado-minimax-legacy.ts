import { plannedMinimaxShotSeconds } from './drado-shot-duration';
import { normalizeMinimaxVocalAction } from './drado-minimax-prompt';
import { minimaxDeliveryRule } from './drado-video-target';

const masterId = /\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g;
const speakerId = /\bSPEAKER(?:_ID)?\s*[:=]\s*@?(CHAR_[A-Z0-9_]+)/i;
const addresseeId = /\bADDRESSEE(?:_ID)?\s*[:=]\s*@?(CHAR_[A-Z0-9_]+)/i;
const exactLine = /\bEXACT_LINE\s*:\s*["“]([^"”\n]+)["”]/i;
const deliveryLock = minimaxDeliveryRule;

function cleanBeat(value: string): string {
  return value.replace(/^\s*\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s\s*:?\s*/i, '')
    .replace(/["“][^"”\n]+["”]/g, '')
    .replace(/\bLINE_ID\s+[A-Z0-9_]+\b/gi, '')
    .replace(/\bholding breath in tense silence\b/gi, 'breathing naturally')
    .replace(/\bstable end-state\b/gi, '')
    .replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, '');
}

/** Rebuild old saved H3 source prompts without changing their exact spoken lines. */
export function repairMinimaxVideoBody(body: string): string {
  if (/^\s*DELIVERY:\s*Normal conversational Indonesian pace;/im.test(body)) {
    const cast = [...new Set(body.match(/\bCHAR_[A-Z0-9_]+\b/g) || [])];
    return body.split('\n').map(line => {
      if (/^\s*DELIVERY\s*:/i.test(line)) return deliveryLock;
      if (/^\s*(?:SCENE|PRE_ACTING|REACTION)\s*:/i.test(line)) return normalizeMinimaxVocalAction(line);
      if (/^\s*LINE_ID\s*:/i.test(line) && !/\bADDRESSEE_ID\s*:/i.test(line) && cast.length === 2) {
        const speaker = speakerId.exec(line)?.[1];
        const target = cast.find(id => id !== speaker);
        if (speaker && target) return line.replace(/\s*\|\s*EXACT_LINE\s*:/i, ` | ADDRESSEE_ID: ${target} | EXACT_LINE:`);
      }
      return line;
    }).join('\n');
  }
  if (/^\s*DELIVERY:\s*(?:Conversational Indonesian at normal speed,|Native Indonesian speaker,)/im.test(body)) {
    return body.split('\n').map(line => /^\s*DELIVERY\s*:/i.test(line) ? deliveryLock : /^\s*(?:SCENE|PRE_ACTING|REACTION)\s*:/i.test(line) ? normalizeMinimaxVocalAction(line) : line).join('\n');
  }
  const ids = [...new Set(body.match(masterId) || [])];
  const cast = ids.filter(id => id.startsWith('CHAR_'));
  if (!cast.length) return body;

  const dialogue: Array<{ speaker: string; addressee?: string; line: string }> = [];
  let speaker = '';
  let addressee = '';
  for (const line of body.split(/\r?\n/)) {
    const found = speakerId.exec(line)?.[1];
    if (found && cast.includes(found)) speaker = found;
    const target = addresseeId.exec(line)?.[1];
    if (target && cast.includes(target)) addressee = target;
    const spoken = exactLine.exec(line)?.[1]?.trim();
    if (!spoken || /^\.{2,}$/.test(spoken)) continue;
    // Old lock paragraphs sometimes quote an example before the real speaker.
    if (!speaker || !cast.includes(speaker)) continue;
    if (!dialogue.some(item => item.speaker === speaker && item.line === spoken)) dialogue.push({ speaker, addressee: addressee || (cast.length === 2 ? cast.find(id => id !== speaker) : undefined), line: spoken });
    speaker = ''; addressee = '';
  }

  const timeline = body.split(/\r?\n/).flatMap(line => {
    if (/^\s*TIMELINE\s*:/i.test(line)) line = line.replace(/^\s*TIMELINE\s*:/i, '');
    return [...line.matchAll(/(?:^|(?<=\s))\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s\s*:?\s*([^\n]*?)(?=\s+\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*s|$)/gi)].map(match => cleanBeat(match[1]));
  }).filter(Boolean);
  const physical = timeline.filter(beat => !/\b(?:speaks?|says?|shouts?|yells?|roars?|screams?|dialogue|ucap|bicara|berkata|berteriak|membentak)\b/i.test(beat));
  const scene = normalizeMinimaxVocalAction(/^\s*(?:SCENE|ACTION)\s*:\s*(.+)$/im.exec(body)?.[1]?.trim()
    || (physical.length > 2 ? physical.slice(1, -1).join('. ') : physical[0]) || '');
  if (!scene) return body;
  const actionBeats = Math.min(5, Math.max(1, physical.length));
  const pre = physical[0] || 'The visible speaker takes a brief breath';
  const reaction = physical.at(-1) && physical.at(-1) !== pre ? physical.at(-1)! : 'The visible listener reacts immediately';
  const base = [
    `CAST: ${cast.join(', ')}.`,
    `SCENE: ${scene}`,
    `PRE_ACTING: ${pre}.`,
    `REACTION: ${reaction}.`,
    `ACTION_BEATS: ${actionBeats}`,
    ...dialogue.map(({ speaker, addressee, line }, index) => `LINE_ID: L${index + 1} | SPEAKER_ID: ${speaker}${addressee ? ` | ADDRESSEE_ID: ${addressee}` : ''} | EXACT_LINE: "${line}"`),
  ].join('\n');
  let seconds: number;
  try { seconds = plannedMinimaxShotSeconds(base, '', ''); }
  catch { return body; }
  const limit = seconds - 0.2;
  let cursor = seconds === 2 ? 0.2 : 0.3;
  const timed = dialogue.map(({ speaker, addressee, line }, index) => {
    const words = line.split(/\s+/).filter(Boolean).length;
    const end = Math.min(limit, cursor + words / 2.8);
    const item = `LINE_ID: L${index + 1} | ${cursor.toFixed(1)}-${end.toFixed(1)}s | SPEAKER_ID: ${speaker}${addressee ? ` | ADDRESSEE_ID: ${addressee}` : ''} | EXACT_LINE: "${line}"`;
    cursor = Math.min(limit, end + 0.2);
    return item;
  });
  const revised = [
    `DURATION: ${seconds}s`,
    `CAST: ${cast.join(', ')}.`,
    `SCENE: ${scene}`,
    `PRE_ACTING: ${pre}.`,
    `ACTION_BEATS: ${actionBeats}`,
    ...timed,
    `REACTION: ${reaction}.`,
    'CAMERA: Begin from the clean frame if available; subtle handheld sway and short tracking follow the actors in medium or medium close-up.',
    deliveryLock,
    'AUDIO: Only the exact dialogue and natural ambience; no subtitles, text or background music.',
  ].join('\n');
  return revised;
}

/** Replace only fenced MiniMax video bodies; image, storyboard and other text stay intact. */
export function repairMinimaxSavedMessage(content: string): string {
  const lines = content.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (!/^#{1,6}\s+MINIMAX\s+H3\s*[—–:-]\s*VIDEO\s+PROMPT\b/i.test(lines[index].trim())) continue;
    let open = index + 1;
    while (open < lines.length && !/^\s*(`{3,}|~{3,})/.test(lines[open]) && open - index <= 5) open++;
    const marker = /^\s*(`{3,}|~{3,})/.exec(lines[open] || '')?.[1];
    if (!marker) continue;
    let close = open + 1;
    while (close < lines.length && !new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`).test(lines[close])) close++;
    if (close >= lines.length) continue;
    const original = lines.slice(open + 1, close).join('\n');
    const repaired = repairMinimaxVideoBody(original);
    if (repaired !== original) {
      const replacement = repaired.split('\n');
      lines.splice(open + 1, close - open - 1, ...replacement);
      index = open + replacement.length + 1;
    } else index = close;
  }
  return lines.join('\n');
}
