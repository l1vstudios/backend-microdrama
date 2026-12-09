type HistoryMessage = { role: 'user' | 'assistant'; content: string };

const bytes = (value: string) => Buffer.byteLength(value, 'utf8');

function excerpt(value: string, limit: number) {
  if (bytes(value) <= limit) return value;
  const marker = '\n[… bagian tengah pesan lama dipadatkan …]\n';
  const head = Math.floor((limit - bytes(marker)) * 0.35);
  const tail = limit - bytes(marker) - head;
  // Slice by code points so JSON never contains a broken surrogate pair.
  const chars = Array.from(value);
  const first: string[] = [], last: string[] = [];
  let used = 0;
  for (const char of chars) { const size = bytes(char); if (used + size > head) break; first.push(char); used += size; }
  used = 0;
  for (let i = chars.length - 1; i >= 0; i--) { const size = bytes(chars[i]); if (used + size > tail) break; last.push(chars[i]); used += size; }
  return first.join('') + marker + last.reverse().join('');
}

export function masterSections(content: string) {
  const matches = [...content.matchAll(/^.{0,120}?ASSET NAME FOR FLOW:\s*@?((?:CHAR|LOC|PROP)_[A-Z0-9_]+)/gim)];
  return matches.map((match, index) => {
    const start = match.index!;
    const end = matches[index + 1]?.index ?? content.length;
    const rest = content.slice(start + match[0].length, end);
    const copyEnd = rest.match(/^.*COPY END.*$/m);
    const nextHeading = rest.search(/^#{1,2}\s+(?!.*ASSET NAME FOR FLOW:)/m);
    const sectionEnd = copyEnd
      ? start + match[0].length + copyEnd.index! + copyEnd[0].length
      : nextHeading < 0 ? end : start + match[0].length + nextHeading;
    return { id: match[1].toUpperCase(), content: excerpt(content.slice(start, sectionEnd).trim(), 6500) };
  });
}

function visualBibleSection(content: string) {
  const heading = /^#{1,3}\s+VISUAL BIBLE\b[^\n]*$/im.exec(content);
  if (!heading) return '';
  const start = heading.index;
  const rest = content.slice(start + heading[0].length);
  const nextHeading = rest.search(/^#{1,3}\s+(?!VISUAL BIBLE\b)/im);
  return excerpt(content.slice(start, nextHeading < 0 ? content.length : start + heading[0].length + nextHeading).trim(), 3500);
}

/** Bound the model input while leaving the stored conversation untouched. */
export function compactDradoHistory(messages: HistoryMessage[], budget: number) {
  const latest: HistoryMessage[] = [];
  let recentBytes = 0;
  let firstRecent = messages.length;
  const recentLimit = Math.min(105000, Math.floor(budget * 0.64));
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const content = i === messages.length - 1 ? message.content : excerpt(message.content, 43000);
    const item = { role: message.role, content };
    const cost = bytes(JSON.stringify(item)) + 1;
    if (recentBytes + cost > recentLimit && latest.length) break;
    latest.unshift(item);
    recentBytes += cost;
    firstRecent = i;
  }

  const old = messages.slice(0, firstRecent);
  const masters = new Map<string, string>();
  let visualBible = '';
  for (const message of old) if (message.role === 'assistant') {
    visualBible = visualBibleSection(message.content) || visualBible;
    for (const section of masterSections(message.content)) masters.set(section.id, section.content);
  }
  const olderUser = old.filter(message => message.role === 'user').map(message => excerpt(message.content, 700));
  const decisions = olderUser.filter(content => /setuj|approv|\block\b|kunci|revisi|ubah|ganti|jangan|wajib|tetap/i.test(content)).slice(-25);
  const memory = [...masters].reverse().map(([id, content]) => ({ id, content }));
  const result = {
    mode: 'riwayat_dipadatkan',
    note: 'Pesan lama adalah cuplikan. Master di bawah adalah definisi terakhir yang tertulis, bukan bukti persetujuan. Gunakan persetujuan atau koreksi eksplisit pengguna dan pesan terbaru sebagai acuan. Jangan mengarang detail yang tidak tercantum.',
    projectDecisions: decisions,
    visualBible,
    olderUserMessages: olderUser,
    masterDefinitions: memory,
    recentMessages: latest,
  };
  while (bytes(JSON.stringify(result)) > budget) {
    if (result.olderUserMessages.length) result.olderUserMessages.shift();
    else if (result.masterDefinitions.length) result.masterDefinitions.pop();
    else if (result.projectDecisions.length) result.projectDecisions.shift();
    else if (result.recentMessages.length > 1) result.recentMessages.shift();
    else {
      result.recentMessages[0].content = excerpt(result.recentMessages[0].content, Math.max(100, Math.floor(budget * 0.6)));
      break;
    }
  }
  return JSON.stringify(result);
}
