import { join } from 'node:path';
import type { Workflow } from './drado-storyboard';
import type { Lighting } from './drado-lighting';

export const horrorSuspenseSkill = {
  name: 'hitchcock-suspense',
  title: 'Hitchcock Suspense & Horror',
  description: 'Dread, ancaman di luar frame, perbedaan informasi penonton dan karakter, waktu scare, dan rasa aman semu.',
  path: join(import.meta.dir, 'skills', 'hitchcock-suspense', 'SKILL.md'),
} as const;

export const superDirectorSkillNames = [
  'cinema-director', 'cinema-director-en', 'zhang-yimou-visual-ritual',
  'wong-kar-wai-emotion', 'ang-lee-emotional-realism', 'johnnie-to-staging',
  'tsui-hark-fantasy-action', 'wong-jing-commercial-hooks',
  'ning-hao-black-comedy', 'zhou-xingchi-director', 'peter-pau-cinematography',
  'cinema-director-master-library', 'ai-short-drama-director-kit',
] as const;

type SkillName = typeof superDirectorSkillNames[number];
export const selectableSuperDirectorSkills = [
  { name: 'wong-jing-commercial-hooks', title: 'Commercial Hooks', description: 'Hook cepat, kejutan, cliffhanger, dan alasan penonton lanjut episode.' },
  { name: 'ang-lee-emotional-realism', title: 'Emotional Realism', description: 'Konflik batin, tekanan keluarga, akting tertahan, dan subteks yang terasa manusiawi.' },
  { name: 'peter-pau-cinematography', title: 'Cinematography', description: 'Cahaya, komposisi, lensa, dan gerak kamera yang mendukung emosi cerita.' },
  { name: 'johnnie-to-staging', title: 'Staging & Tension', description: 'Blocking tokoh, jarak antar karakter, tekanan ruang, dan tensi tanpa banyak dialog.' },
  { name: 'wong-kar-wai-emotion', title: 'Mood & Longing', description: 'Romansa, rindu, ingatan, waktu, dan atmosfer kota yang puitis.' },
  { name: 'zhou-xingchi-director', title: 'Comedy Beats', description: 'Komedi karakter, gag visual, perubahan status, dan ritme adegan.' },
  { name: 'ning-hao-black-comedy', title: 'Black Comedy', description: 'Komedi gelap yang membumi, salah paham, dan sebab-akibat berlapis.' },
  { name: 'tsui-hark-fantasy-action', title: 'Fantasy Action', description: 'Aksi fantasi, wuxia, koreografi, dan tontonan visual yang dinamis.' },
  { name: 'zhang-yimou-visual-ritual', title: 'Visual Ritual', description: 'Warna simbolik, komposisi seremonial, tekstur budaya, dan gerak kelompok.' },
] as const;
export const maxSuperDirectorSkills = 5;
export function validSuperDirectorSkills(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= maxSuperDirectorSkills && new Set(value).size === value.length &&
    value.every(name => typeof name === 'string' && selectableSuperDirectorSkills.some(skill => skill.name === name));
}
type SourceContext = { latestMessage?: string; projectPremise?: string; workflow?: Workflow; lighting?: Lighting; superDirectorSkills?: string[] };

const methods: Partial<Record<SkillName, string[]>> = {
  'zhang-yimou-visual-ritual': ['references/method.md'],
  'wong-kar-wai-emotion': ['references/method.md'],
  'ang-lee-emotional-realism': ['references/method.md'],
  'johnnie-to-staging': ['references/method.md'],
  'tsui-hark-fantasy-action': ['references/method.md'],
  'wong-jing-commercial-hooks': ['references/method.md'],
  'ning-hao-black-comedy': ['references/method.md'],
  'zhou-xingchi-director': ['references/director-method.md', 'references/comedy-mechanics.md'],
  'peter-pau-cinematography': ['references/cinematography-method.md'],
  'cinema-director-master-library': ['references/coverage-matrix.md'],
};

const explicitStyles: Array<[RegExp, SkillName]> = [
  [/zhang.?yimou|zhang yimou|zhang-yimou|张艺谋|warna simbol|ritual visual/i, 'zhang-yimou-visual-ritual'],
  [/wong.?kar.?wai|wong-kar-wai|王家卫|melankoli|memori kota/i, 'wong-kar-wai-emotion'],
  [/ang.?lee|ang-lee|李安|realism[eo] emosional/i, 'ang-lee-emotional-realism'],
  [/johnnie.?to|johnnie-to|杜琪峰|staging|blocking/i, 'johnnie-to-staging'],
  [/tsui.?hark|tsui-hark|徐克|wuxia|fantasi aksi/i, 'tsui-hark-fantasy-action'],
  [/wong.?jing|wong-jing|王晶|hook komersial/i, 'wong-jing-commercial-hooks'],
  [/ning.?hao|ning-hao|宁浩|komedi hitam/i, 'ning-hao-black-comedy'],
  [/zhou.?xingchi|zhou-xingchi|周星驰|stephen.?chow/i, 'zhou-xingchi-director'],
  [/peter.?pau|peter-pau|鲍德熹|sinematografi/i, 'peter-pau-cinematography'],
];

/** Route the original files as references; use at most three lenses per scene. */
export function selectSuperDirectorSkills(context: SourceContext = {}): SkillName[] {
  if (context.superDirectorSkills?.length) return ['cinema-director', 'ai-short-drama-director-kit', ...(context.superDirectorSkills as SkillName[])];
  const latest = context.latestMessage || '';
  const brief = `${context.projectPremise || ''}\n${latest}`;
  const explicit = explicitStyles.filter(([pattern]) => pattern.test(latest)).map(([, name]) => name);
  const comedy = /komedi|comedy|lucu|humor/i.test(brief);
  const crime = /kriminal|crime|noir|mafia|gangster|interogasi/i.test(brief);
  const fantasy = /fantasi|fantasy|wuxia|sihir|magic|action|pertarungan|adegan aksi|film aksi|baku hantam|laga/i.test(brief);
  const romance = /romantis|romance|cinta|rindu|patah hati/i.test(brief);
  const visualRitual = /ritual visual|warna simbolik|simbolisme visual|palet monokrom|kolosal/i.test(brief);
  const story: SkillName = comedy && /hitam|black|satir|absurd/i.test(brief) || crime ? 'ning-hao-black-comedy' : 'wong-jing-commercial-hooks';
  const scene: SkillName = comedy ? 'zhou-xingchi-director' : crime ? 'johnnie-to-staging' : 'ang-lee-emotional-realism';
  const visual: SkillName = fantasy ? 'tsui-hark-fantasy-action' : visualRitual ? 'zhang-yimou-visual-ritual' : romance ? 'wong-kar-wai-emotion' : 'peter-pau-cinematography';
  const focused = [...new Set([...explicit, story, scene, visual])].slice(0, maxSuperDirectorSkills);
  const selected: SkillName[] = ['cinema-director', 'ai-short-drama-director-kit', ...focused];
  if (/master.?library|daftar sutradara|referensi sutradara|banyak sutradara/i.test(latest)) selected.push('cinema-director-master-library');
  if (/jawab dalam bahasa inggris|answer in english|english output/i.test(latest)) selected.push('cinema-director-en');
  return selected;
}

export async function loadSuperDirectorSource(root: string | undefined, context: SourceContext = {}) {
  const horror = context.lighting === 'horror';
  const horrorFile = Bun.file(horrorSuspenseSkill.path);
  if (horror && !await horrorFile.exists()) throw new Error(`Skill Horror tidak ditemukan: ${horrorSuspenseSkill.path}`);
  const horrorText = horror ? `--- HORROR SOURCE: skills/hitchcock-suspense/SKILL.md ---\n${await horrorFile.text()}` : '';
  const horrorName = `drado/${horrorSuspenseSkill.name}`;
  if (!root) return { names: horror ? [horrorName] : [] as string[], text: horrorText };
  const selected = selectSuperDirectorSkills(context);
  const files: string[] = selected.flatMap(name => [`skills/${name}/SKILL.md`, ...(methods[name] || []).map(path => `skills/${name}/${path}`)]);
  const dialogue = /dialog|naskah|script|storyboard|episode|shot|omni|drama/i.test(`${context.latestMessage || ''} ${context.workflow || ''}`);
  if (dialogue) files.push('skills/cinema-director/references/03_声音系统_台词音效无BGM.md');
  if (context.workflow === 'storyboard' || /storyboard|shot|blocking|adegan/i.test(context.latestMessage || '')) files.push('skills/cinema-director/references/29_调度图圣经_文字版站位灯位机位图.md');
  if (context.workflow === 'storyboard' || /storyboard|shot|transisi|sambung|cut|editing|angle/i.test(context.latestMessage || '')) files.push('skills/cinema-director/references/25_剪辑衔接与首尾帧圣经.md');
  const entries = await Promise.all([...new Set(files)].map(async path => {
    const file = Bun.file(join(root, path));
    if (!await file.exists()) throw new Error(`Skill Super Director tidak lengkap: ${path}. Periksa folder skills/super-director di workspace.`);
    return `--- SUPER DIRECTOR SOURCE: ${path} ---\n${await file.text()}`;
  }));
  const manual = context.superDirectorSkills?.length ? `PILIHAN MANUAL PENGGUNA: ${context.superDirectorSkills.join(', ')}. Gunakan lensa ini untuk keputusan kreatif; jangan menggantinya dengan pilihan otomatis berdasarkan judul atau genre. Skill inti cinema-director dan kit tetap menjadi panduan umum.` : 'MODE OTOMATIS: pilih lensa sutradara sesuai kebutuhan cerita.';
  const preface = `SUMBER KREATIF SUPER DIRECTOR (dibaca dari salinan lokal, bukan simulasi skill): ${manual} ${horror ? 'Preset Horror mengaktifkan Hitchcock Suspense sebagai lensa tambahan otomatis di luar lima slot manual; gunakan prinsip suspense pada adegan yang relevan tanpa mengganti pilihan pengguna.' : ''} Pilih prinsip yang relevan untuk tujuan emosi, dialog, blocking, visual, dan ritme. Aturan Drado dan permintaan pengguna tetap menentukan format output, durasi 4/6/8/10 detik termasuk mode Storyboard, status aset, voice lock, serta continuity. Produksi cerita/episode/storyboard harus memuat SEMUA shot dalam paket, bukan satu shot contoh. Pilih durasi terkecil yang memuat dialog pada tempo Indonesia alami dengan pre-acting dan reaksi; jangan seragam 8 detik. Prompt Omni menjaga satu tubuh/wajah per karakter dan audio hanya LINE_ID plus ambience alami tanpa musik, backsound, score, stinger, whoosh, atau SFX buatan. Setiap detik harus berisi aksi, perubahan ekspresi atau reaksi yang bermakna. Kamera aktif mengikuti aksi dengan tracking atau push-in bermotivasi, tanpa diam statis. Sebelum cut/reverse ke tokoh di arah ruang berbeda, dorong framing ke ekspresi wajah tokoh asal sebagai jembatan, selesaikan line dan reaksi, lalu pindah angle di sisi axis yang sama; pertahankan mark fisik semua tokoh. Jangan menyalin format enam bagian atau durasi 15 detik dari sumber ke output Drado. Dari lensa yang dimuat, gunakan maksimal tiga yang paling relevan per adegan; jelaskan penerapannya lewat keputusan konkret, tanpa mengaku meniru pribadi sutradara. Semua camera mark/penyangga adalah metadata produksi di luar frame; jangan namai tripod atau alat kru di prompt final jika bukan properti cerita. Perintah fisik dalam dialog harus diikuti aksi kepatuhan atau penolakan yang terlihat dan sinkron sampai shot berikutnya. Jangan menganggap rujukan file lain sudah dibaca bila tidak terlampir di bawah.`;
  return { names: [...selected.map(name => `super-director/${name}`), ...(horror ? [horrorName] : [])], text: `${preface}\n\n${entries.join('\n\n')}${horror ? `\n\n${horrorText}` : ''}` };
}

export async function inspectSuperDirectorSource(root: string | undefined) {
  return Promise.all(superDirectorSkillNames.map(async name => ({
    name,
    ...selectableSuperDirectorSkills.find(skill => skill.name === name),
    available: Boolean(root && await Bun.file(join(root, 'skills', name, 'SKILL.md')).exists()),
  })));
}
