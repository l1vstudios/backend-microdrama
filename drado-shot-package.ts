import type { Runner } from './drado';
import { normalizeEscapedMarkdown } from './drado-omni-output';

function declaredCount(answer: string): number | undefined {
  const count = Number(/^SHOT_COUNT:\s*(\d+)\s*$/im.exec(answer)?.[1]);
  return Number.isInteger(count) && count > 0 && count <= 100 ? count : undefined;
}

const shotHeading = /^#{2,4}\s+(?:S|SHOT\s*S?)0*(\d+)\b[^\n]*$/gim;

function shotSections(answer: string): Map<number, string> {
  const starts = [...answer.matchAll(shotHeading)];
  const shots = new Map<number, string>();
  for (let index = 0; index < starts.length; index++) {
    const start = starts[index];
    const end = starts[index + 1]?.index ?? answer.length;
    const section = answer.slice(start.index!, end).trim();
    const image = /^#{2,5}\s+(?:NANO\s+BANANA\s+PRO|CLEAN\s+START\s+FRAME)\s*[—–:-]/im.test(section);
    const video = /^#{2,5}\s+(?:OMNI(?:\s+FLASH)?|MINIMAX(?:\s+H3)?)\s*[—–:-]\s*(?:\d+(?:\.\d+)?s\s*)?VIDEO\s+PROMPT\b/im.test(section);
    const fences = (section.match(/^\s*(?:```|~~~)/gm) || []).length;
    if (image && video && fences >= 4) {
      shots.set(Number(start[1]), section);
    }
  }
  return shots;
}

export function missingPlannedShots(answer: string): number[] {
  const count = declaredCount(answer);
  if (!count) return [];
  const found = shotSections(answer);
  return Array.from({ length: count }, (_, index) => index + 1).filter(number => !found.has(number));
}

function mergeShot(answer: string, number: number, section: string): string {
  const existing = [...answer.matchAll(shotHeading)].find(match => Number(match[1]) === number);
  if (existing) {
    const rest = answer.slice(existing.index + existing[0].length);
    const nextShot = [...rest.matchAll(shotHeading)][0];
    const nextSection = /^##\s+(?!S\d+\b|SHOT\s*S?\d+\b)[^\n]+$/im.exec(rest);
    const nextOffset = Math.min(nextShot?.index ?? Infinity, nextSection?.index ?? Infinity);
    const end = Number.isFinite(nextOffset) ? existing.index + existing[0].length + nextOffset : answer.length;
    return `${answer.slice(0, existing.index)}${section}\n\n${answer.slice(end).trimStart()}`;
  }
  const nextShot = [...answer.matchAll(shotHeading)].find(match => Number(match[1]) > number);
  if (nextShot) return `${answer.slice(0, nextShot.index).trimEnd()}\n\n${section}\n\n${answer.slice(nextShot.index)}`;
  const notes = /^##\s+Catatan produksi\b/im.exec(answer);
  if (notes) return `${answer.slice(0, notes.index).trimEnd()}\n\n${section}\n\n${answer.slice(notes.index)}`;
  return `${answer.trimEnd()}\n\n${section}\n`;
}

function compactContext(answer: string): string {
  return answer.replace(/(?:```|~~~)[^\n]*\n[\s\S]*?\n(?:```|~~~)/g, '[copy block already written]').slice(0, 14000);
}

/** Complete declared shots one at a time; keep useful output if the provider stops. */
export async function completeShotPackage(answer: string, runner: Runner, signal: AbortSignal, cwd: string, context?: Parameters<Runner>[3]): Promise<string> {
  const count = declaredCount(answer);
  if (!count) return answer;
  const failures = new Map<number, number>();
  for (let attempt = 0; attempt < Math.min(count * 2 + 2, 24); attempt++) {
    const missing = missingPlannedShots(answer);
    if (!missing.length) return answer;
    const target = missing[0];
    const previous = shotSections(answer).get(target - 1)?.slice(-6000) || '';
    const request = `LANJUTKAN PAKET DRADO, hanya SATU shot S${String(target).padStart(2, '0')} dari SHOT_COUNT: ${count}. Keluarkan tepat satu heading ## S${String(target).padStart(2, '0')} — waktu | durasi ${/MINIMAX\s+H3/i.test(answer) ? '2/4/6/8/10s' : '4/6/8/10s'} | judul, lalu ### NANO BANANA PRO — 5-PANEL STORYBOARD REFERENCE dan ### OMNI FLASH — VIDEO PROMPT (atau MINIMAX H3 bila target video proyek itu). KEDUA prompt wajib berada dalam fenced code block lengkap. Jangan tulis ulang master, shot lain, menu, penjelasan atau pertanyaan. Pilih durasi yang cukup untuk dialog dan aksi; lanjutkan END_STATE sebelumnya.\n\nPERMINTAAN PENGGUNA:\n${context?.latestMessage?.slice(0, 5000) || ''}\n\nPETA PROYEK DAN MASTER ID:\n${compactContext(answer)}\n\nSHOT SEBELUMNYA:\n${previous}`;
    let result: Awaited<ReturnType<Runner>>;
    try { result = await runner(request, signal, cwd, context); }
    catch (error) { if (signal.aborted) throw error; break; }
    signal.throwIfAborted();
    const continuation = normalizeEscapedMarkdown(typeof result === 'string' ? result : result.content);
    const found = shotSections(continuation);
    const additions = missing.map(number => ({ number, section: found.get(number) })).filter((item): item is { number: number; section: string } => Boolean(item.section));
    if (!additions.length) {
      failures.set(target, (failures.get(target) || 0) + 1);
      if (failures.get(target)! >= 2) break;
      continue;
    }
    for (const { number, section } of additions) answer = mergeShot(answer, number, section);
  }
  const remaining = missingPlannedShots(answer);
  if (remaining.length) answer = `${answer.trimEnd()}\n\n## Status paket shot\n\nShot yang masih perlu dilengkapi: ${remaining.map(number => `S${String(number).padStart(2, '0')}`).join(', ')}. Master dan shot yang sudah jadi tetap tersimpan; permintaan lanjutan akan meneruskan bagian ini.\n`;
  return answer;
}
