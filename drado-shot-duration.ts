/** The script is the source of the shot length; media controls may carry stale defaults. */
export function plannedShotSeconds(prompt: string, source: string, targetId: string): number | undefined {
  const number = /^shot:(\d+)$/.exec(targetId)?.[1];
  const sections = source.split(/(?=^#{1,3}\s+S\d+\b)/gim);
  const shot = number ? sections.find(section => new RegExp(`^#{1,3}\\s+S0*${Number(number)}\\b`, 'im').test(section)) || '' : '';
  const heading = /^#{1,3}\s+S\d+\s*[—–-][^\n]*?\|\s*(\d+)\s*s\s*\|/im.exec(shot)?.[1];
  const declared = [...prompt.matchAll(/^\s*(?:DURATION(?:\s*&\s*FORMAT)?|DURASI|CLIP_DURATION)\s*:\s*(\d+)\s*(?:s|seconds|detik)?\b/gim)].map(match => Number(match[1]));
  const durations = [...new Set([...declared, ...(heading ? [Number(heading)] : [])])];
  if (durations.some(seconds => ![2, 4, 6, 8, 10].includes(seconds))) throw new Error('Durasi shot harus 2, 4, 6, 8, atau 10 detik.');
  if (durations.length > 1) throw new Error('Durasi heading shot dan prompt video tidak sama. Minta Drado memperbaiki shot sebelum generate.');
  return durations[0];
}

/** Use the shot's declared H3 duration; estimate only when the prompt omits it. */
export function plannedMinimaxShotSeconds(prompt: string, source: string, targetId: string): number {
  const declared = plannedShotSeconds(prompt, '', '') ?? plannedShotSeconds('', source, targetId);
  const windows = [...prompt.matchAll(/\b(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*s\b/gi)];
  const timedEnd = windows.reduce((latest, match) => Math.max(latest, Number(match[2])), 0);
  if (timedEnd > 10) throw new Error('Timeline MiniMax melewati 10 detik. Pecah adegan menjadi beberapa shot.');
  const lines = [...prompt.matchAll(/\bEXACT_LINE\s*:\s*["“]([^"”\n]+)["”]/gi)];
  const words = lines.reduce((total, match) => total + match[1].trim().split(/\s+/).length, 0);
  const actionLines = prompt.split(/\r?\n/).filter(line => /^\s*(?:SCENE|ACTION|START_STATE|PRE_ACTING|PERFORMANCE|TIMELINE|OTS_COVERAGE|END_STATE|VISUAL)\s*:/i.test(line));
  if (!actionLines.length) actionLines.push(...prompt.split(/\r?\n/).filter(line => line.trim() && !/^\s*(?:DURATION|DURASI|CLIP_DURATION|LINE_ID|SPEAKER_ID|VOICE_ID|MINIMAX_H3_VIDEO_LOCK|MASTER_|COPY\s|```|~~~)/i.test(line) && !/\bEXACT_LINE\s*:/i.test(line)));
  const explicitBeats = /^\s*ACTION_BEATS\s*:\s*([1-5])\s*$/im.exec(prompt)?.[1];
  const actionBeats = explicitBeats ? Number(explicitBeats) : actionLines.reduce((total, line) => total + line.split(/[,;.]|\bthen\b|\blalu\b/i).filter(part => /[a-zA-Z]/.test(part)).length, 0);
  const actionNeeded = Math.min(10, 2 + Math.max(0, actionBeats - 2) * 1.5);
  // Visible action can happen while a character speaks; adding both clocks
  // would pad every dialogue shot and make the performance unnaturally slow.
  const speechNeeded = words ? 0.45 + words / 2.8 + Math.max(0, lines.length - 1) * 0.35 : 0;
  if (declared) {
    if (timedEnd > declared) throw new Error(`Timeline MiniMax mencapai ${timedEnd}s, melebihi DURATION ${declared}s. Perbaiki timeline atau durasi prompt sebelum generate.`);
    if (speechNeeded > declared - 0.2) throw new Error(`Dialog MiniMax terlalu panjang untuk DURATION ${declared}s. Perpanjang durasi prompt atau ringkas dialog.`);
    return declared;
  }
  const needed = Math.max(speechNeeded, actionNeeded);
  const chosen = [2, 4, 6, 8, 10].find(seconds => seconds >= needed);
  if (!chosen) throw new Error('Aksi dan dialog terlalu panjang untuk MiniMax H3 10 detik. Pecah menjadi beberapa shot.');
  return chosen;
}

/** Catch a clearly overfilled timed line before it can be sent to a video model. */
export function validateTimedDialogue(prompt: string, seconds: number): void {
  for (const line of prompt.split(/\r?\n/)) {
    if (!/\bLINE_ID\s*:/i.test(line) || !/\bEXACT_LINE\s*:/i.test(line)) continue;
    const window = /\b(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*s\b/i.exec(line);
    if (!window) continue;
    const start = Number(window[1]);
    const end = Number(window[2]);
    if (end <= start || end > seconds) throw new Error('Jendela dialog melewati durasi shot. Minta Drado menata ulang durasi dan timeline.');
    const spoken = /\bEXACT_LINE\s*:\s*["“]([^"”]+)["”]/i.exec(line)?.[1];
    if (!spoken) continue;
    const words = spoken.trim().split(/\s+/).length;
    if (words / (end - start) > 3) throw new Error('Dialog terlalu padat untuk jendela waktunya. Minta Drado memperpanjang atau memecah shot agar ucapan tidak terpotong.');
  }
}
