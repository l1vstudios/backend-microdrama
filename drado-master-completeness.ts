import type { Runner } from './drado';
import { masterSections } from './drado-history';
import { normalizeEscapedMarkdown } from './drado-omni-output';

type Message = { role: 'user' | 'assistant'; content: string };

const assetIdPattern = /\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g;
const hasProductionPrompt = (answer: string) => /^#{1,3}\s+(?:S\d+\b|NANO BANANA PRO\b|OMNI FLASH\b|MINIMAX H3\b|CLEAN START FRAME\b)/im.test(answer);

export function missingMasterReferences(answer: string, history: Message[]): string[] {
  if (!hasProductionPrompt(answer)) return [];
  const defined = new Set(history.filter(message => message.role === 'assistant').flatMap(message => masterSections(message.content).map(section => section.id)));
  for (const id of validMasterBlocks(answer).keys()) defined.add(id);
  return [...new Set(answer.match(assetIdPattern) || [])].filter(id => !defined.has(id));
}

function validMasterBlocks(content: string): Map<string, string> {
  const assetHeading = /^ {0,3}#{1,4}\s+(?:\*\*)?ASSET\s+NAME\s+FOR\s+FLOW\s*:\s*`?@?((?:CHAR|LOC|PROP)_[A-Z0-9_]+)`?(?:\*\*)?[^\n]*$/gim;
  const headings = [...content.matchAll(assetHeading)];
  const valid = new Map<string, string>();
  for (let index = 0; index < headings.length; index++) {
    const start = headings[index].index!;
    const rest = content.slice(start + headings[index][0].length);
    const nextSection = rest.search(/^ {0,3}#{1,2}\s+/m);
    const nextAsset = headings[index + 1] ? headings[index + 1].index! - start - headings[index][0].length : -1;
    const offsets = [nextSection, nextAsset].filter(offset => offset >= 0);
    const block = content.slice(start, offsets.length ? start + headings[index][0].length + Math.min(...offsets) : content.length).trim();
    const masterHeading = /^ {0,3}#{1,4}\s+(?=[^\n]*\bMASTER\b)(?=[^\n]*(?:NANO\s+BANANA\s+PRO|CHARACTER|LOCATION|PROP))[^\n]*$/im.exec(block);
    if (!masterHeading) continue;
    const afterHeading = block.slice(masterHeading.index + masterHeading[0].length).trim();
    const fenced = /^ {0,3}(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]+?)\r?\n {0,3}(?:`{3,}|~{3,})[ \t]*$/m.exec(afterHeading);
    const unfenced = afterHeading.split(/^ {0,3}#{1,4}\s+/m)[0]?.trim() || '';
    const prompt = (fenced?.[2] || unfenced).trim();
    if (prompt.length < 30) continue;
    const id = headings[index][1].toUpperCase();
    const kind = id.startsWith('CHAR_') ? 'CHARACTER' : id.startsWith('LOC_') ? 'LOCATION' : 'PROP';
    const status = /\bStatus\s*:\s*([^\n]+)/i.exec(block)?.[1]?.trim() || 'DESIGNED / PENDING VISUAL CHECK';
    valid.set(id, `## ASSET NAME FOR FLOW: ${id}\nStatus: ${status}\n### NANO BANANA PRO — ${kind} MASTER\n\`\`\`text\n${prompt}\n\`\`\``);
  }
  return valid;
}

function singleMasterFallback(content: string, id: string): string | undefined {
  if (!content.includes(id) || /^#{1,3}\s+S\d+\b/im.test(content)) return undefined;
  const match = /^ {0,3}(?:`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]+?)\r?\n {0,3}(?:`{3,}|~{3,})[ \t]*$/m.exec(content);
  const prompt = match?.[1]?.trim();
  if (!prompt || prompt.length < 30 || !prompt.includes(id)) return undefined;
  const kind = id.startsWith('CHAR_') ? 'CHARACTER' : id.startsWith('LOC_') ? 'LOCATION' : 'PROP';
  return `## ASSET NAME FOR FLOW: ${id}\nStatus: DESIGNED / PENDING VISUAL CHECK\n### NANO BANANA PRO — ${kind} MASTER\n\`\`\`text\n${prompt}\n\`\`\``;
}

function showInheritedMasterReferences(answer: string): string {
  if (!hasProductionPrompt(answer)) return answer;
  const ids = [...new Set(answer.match(assetIdPattern) || [])];
  const current = validMasterBlocks(answer);
  const inherited = ids.filter(id => !current.has(id));
  if (!inherited.length) return answer;
  const rows = inherited.map(id => `| @${id} | ${id.startsWith('CHAR_') ? 'Karakter' : id.startsWith('LOC_') ? 'Lokasi' : 'Properti'} | Master tertulis pada jawaban sebelumnya; lampirkan gambar master yang benar-benar disetujui sebelum generate. |`);
  return `## Master reference\n\n| ID | Jenis | Sumber visual |\n| --- | --- | --- |\n${rows.join('\n')}\n\n${answer}`;
}

/** Complete the actual master prompts before storing a generated shot response. */
export async function completeMasterReferences(
  answer: string,
  history: Message[],
  runner: Runner,
  signal: AbortSignal,
  cwd: string,
  context?: Parameters<Runner>[3],
): Promise<string> {
  const missing = missingMasterReferences(answer, history);
  if (!missing.length) return showInheritedMasterReferences(answer);
  const latestRequest = [...history].reverse().find(message => message.role === 'user')?.content || '';
  const sceneOutline = answer.replace(/```[\s\S]*?```/g, '').slice(0, 6000);
  const blocks = new Map<string, string>();
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = missing.filter(id => !blocks.has(id));
    if (!remaining.length) break;
    const groups = attempt === 0 ? [remaining] : remaining.map(id => [id]);
    for (const group of groups) {
      const id = group[0];
      const kind = id.startsWith('CHAR_') ? 'CHARACTER' : id.startsWith('LOC_') ? 'LOCATION' : 'PROP';
      const prompt = group.length === 1
        ? `Buat HANYA satu master reference untuk ID persis ${id}. Header pertama wajib ## ASSET NAME FOR FLOW: ${id}. Berikutnya tulis Status: DESIGNED / PENDING VISUAL CHECK dan ### NANO BANANA PRO — ${kind} MASTER, lalu satu fenced code block text berisi prompt gambar master lengkap dalam bahasa Inggris. Jangan tulis shot atau ID master lain. Gunakan detail permintaan pengguna: ${latestRequest.slice(0, 12000)}. Konteks adegan: ${sceneOutline.slice(0, 2500)}`
        : `Lengkapi paket MASTER REFERENCE yang terlewat pada jawaban storyboard/shot. Jawab HANYA blok master, tanpa shot, tanpa catatan umum. Buat SATU blok untuk SETIAP ID ini: ${group.join(', ')}. Jangan melewatkan satu ID pun. Gunakan detail yang diberikan pengguna sebagai sumber tertinggi; pilih detail produksi konsisten untuk bagian yang belum disebut. Untuk karakter tulis identitas wajah, rambut/hijab, kulit, proporsi, pakaian dan aksesori yang stabil dalam lima pandangan pada master sheet 16:9. Untuk lokasi tulis floorplan tetap, pintu, ruang, furnitur, bahan dan sumber cahaya; untuk properti tulis bentuk, bahan, warna, ukuran dan pemilik. Jangan mengklaim gambar sudah dibuat atau disetujui; status DESIGNED / PENDING VISUAL CHECK. Jika koridor dan kamar hotel adalah dua set fisik yang berbeda, buat juga master lokasi kamar dengan ID LOC_ yang unik. Format setiap blok PERSIS seperti ini, di luar code fence untuk heading:\n## ASSET NAME FOR FLOW: CHAR_NAMA_01\nStatus: DESIGNED / PENDING VISUAL CHECK\n### NANO BANANA PRO — CHARACTER MASTER\n\`\`\`text\nCreate a reusable character master sheet for @CHAR_NAMA_01 ...\n\`\`\`\nGunakan LOCATION MASTER atau PROP MASTER untuk ID selain CHAR. Semua prompt master harus lengkap dan berbahasa Inggris.\n\nPERMINTAAN PENGGUNA:\n${latestRequest.slice(0, 12000)}\n\nRINGKASAN SHOT YANG SUDAH DITULIS:\n${sceneOutline}`;
      const result = await runner(prompt, signal, cwd, context);
      const supplement = normalizeEscapedMarkdown(typeof result === 'string' ? result : result.content).trim();
      for (const [foundId, block] of validMasterBlocks(supplement)) if (!blocks.has(foundId)) blocks.set(foundId, block);
      if (group.length === 1 && !blocks.has(id)) {
        const recovered = singleMasterFallback(supplement, id);
        if (recovered) blocks.set(id, recovered);
      }
    }
  }
  const stillMissing = missing.filter(id => !blocks.has(id));
  if (stillMissing.length) throw new Error(`Master reference belum lengkap untuk ${stillMissing.join(', ')}. Coba generate ulang; jawaban parsial tidak disimpan.`);
  return showInheritedMasterReferences(`${[...blocks.values()].join('\n\n')}\n\n${answer}`);
}
