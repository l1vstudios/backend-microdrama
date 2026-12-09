import { compileOrganicVideoPrompt } from './drado-organic-video';
import type { Workflow } from './drado-storyboard';

const omniHeading = /^\s*#{2,6}\s+OMNI(?:\s+FLASH)?\s*[—–:-]\s*(?:\[[^\]\r\n]+\]\s*|\d+(?:\.\d+)?s\s*)?VIDEO\s+PROMPT[^\n]*$/gim;
const gateStart = /^\s*(?:SHOT_WARDROBE_MASTER_ONLY_LOCK_V1|OMNI_MASTER_REFERENCE_LOCK_V1):/i;

function durationFor(shot: string, prompt: string, workflow?: Workflow): number | undefined {
  const heading = /\b(2|4|6|8|10)s\b/i.exec(shot)?.[1];
  const declared = /\b(?:DURATION|DURASI|CLIP_DURATION):\s*(2|4|6|8|10)\s*s?\b/i.exec(prompt)?.[1];
  const mode = /\bMODE:\s*one\s+(2|4|6|8|10)s\b/i.exec(prompt)?.[1];
  return Number(heading || declared || mode) || undefined;
}

function compile(prompt: string, shot: string, workflow?: Workflow): string | undefined {
  const duration = durationFor(shot, prompt, workflow);
  if (!duration) return;
  const result = compileOrganicVideoPrompt({
    prompt,
    duration,
    aspectRatio: '9:16',
    storyboard: workflow === 'storyboard' || /\bSTORYBOARD_EP\d+_C\d+_01\b/i.test(prompt),
  });
  return result.valid ? result.prompt : undefined;
}

/** Compact only Omni video blocks in the UI answer. Return the original plan separately. */
export function compileOrganicOmniAnswer(source: string, workflow?: Workflow): { content: string; directorSource?: string } {
  const headings = [...source.matchAll(omniHeading)];
  if (!headings.length && gateStart.test(source)) {
    const prompt = compile(source, '', workflow);
    if (!prompt || prompt === source) return { content: source };
    const duration = durationFor('', source, workflow)!;
    const storyboardId = /\bSTORYBOARD_EP(\d+)_C(\d+)_01\b/i.exec(source);
    const shotNumber = storyboardId ? Number(storyboardId[2]) : 1;
    const heading = `## S${String(shotNumber).padStart(2, '0')} — 00:00–00:${String(duration).padStart(2, '0')} | ${duration}s | Omni Flash`;
    return { content: `${heading}\n\n### OMNI FLASH — VIDEO PROMPT\n\n\`\`\`text\n${prompt}\n\`\`\``, directorSource: source };
  }
  if (!headings.length) return { content: source };

  let result = source;
  let changed = false;
  for (const match of headings.reverse()) {
    const start = match.index! + match[0].length;
    const after = result.slice(start);
    const opening = /\s*\n[ \t]*```[^\n]*\n/.exec(after);
    if (!opening || opening.index !== 0) continue;
    const bodyStart = start + opening[0].length;
    const closing = /\n[ \t]*```/.exec(result.slice(bodyStart));
    if (!closing) continue;
    const bodyEnd = bodyStart + closing.index;
    const nextHeading = /^\s*#{2,6}\s+/m.exec(result.slice(bodyStart, bodyEnd));
    if (nextHeading) continue;
    const shotHeading = result.slice(0, match.index).split('\n').reverse().find(line => /^\s*##\s+S\d+/i.test(line)) || match[0];
    const original = result.slice(bodyStart, bodyEnd);
    const compact = compile(original, shotHeading, workflow);
    if (!compact || compact === original) continue;
    result = result.slice(0, bodyStart) + compact + result.slice(bodyEnd);
    changed = true;
  }
  return changed ? { content: result, directorSource: source } : { content: source };
}
