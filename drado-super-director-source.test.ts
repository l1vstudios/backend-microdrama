import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { inspectSuperDirectorSource, loadSuperDirectorSource, selectSuperDirectorSkills, validSuperDirectorSkills } from './drado-super-director-source';

const root = join(import.meta.dir, '..', 'morai', 'skills', 'super-director');

test('all thirteen original Super Director skills are present in the workspace copy', async () => {
  const catalog = await inspectSuperDirectorSource(root);
  expect(catalog).toHaveLength(13);
  expect(catalog.every(skill => skill.available)).toBe(true);
});

test('storyboard loads original core, dialogue, blocking, and three relevant director lenses', async () => {
  const source = await loadSuperDirectorSource(root, { latestMessage: 'Rumah yang Dijual: drama keluarga', workflow: 'storyboard' });
  expect(source.names).toContain('super-director/cinema-director');
  expect(source.names).toContain('super-director/ai-short-drama-director-kit');
  expect(source.names).toContain('super-director/ang-lee-emotional-realism');
  expect(source.names).toContain('super-director/peter-pau-cinematography');
  expect(source.names).not.toContain('super-director/tsui-hark-fantasy-action');
  expect(source.text).toContain('SUPER DIRECTOR SOURCE: skills/cinema-director/references/03_声音系统_台词音效无BGM.md');
  expect(source.text).toContain('SUPER DIRECTOR SOURCE: skills/cinema-director/references/29_调度图圣经_文字版站位灯位机位图.md');
  expect(source.text).toContain('SUPER DIRECTOR SOURCE: skills/cinema-director/references/25_剪辑衔接与首尾帧圣经.md');
  expect(source.text).toContain('Public role:');
});

test('genre and named-director requests route to the matching original skill files', () => {
  expect(selectSuperDirectorSkills({ latestMessage: 'Buat komedi hitam ala Ning Hao dan Zhou Xingchi' })).toContain('ning-hao-black-comedy');
  expect(selectSuperDirectorSkills({ latestMessage: 'Buat komedi hitam ala Ning Hao dan Zhou Xingchi' })).toContain('zhou-xingchi-director');
  expect(selectSuperDirectorSkills({ latestMessage: 'Buat aksi fantasi wuxia' })).toContain('tsui-hark-fantasy-action');
  expect(selectSuperDirectorSkills({ latestMessage: 'Pakai Wong Kar-wai untuk romansa kota' })).toContain('wong-kar-wai-emotion');
  expect(selectSuperDirectorSkills({ latestMessage: 'Kaji master library referensi sutradara' })).toContain('cinema-director-master-library');
  expect(selectSuperDirectorSkills({ latestMessage: 'Answer in English' })).toContain('cinema-director-en');
  const family = selectSuperDirectorSkills({ latestMessage: 'Buat storyboard drama keluarga: dialog, tatapan, dan reaksi pendengar menyampaikan emosi' });
  expect(family).toContain('peter-pau-cinematography');
  expect(family).not.toContain('tsui-hark-fantasy-action');
});

test('manual selection loads only the chosen director lenses even when title suggests another genre', async () => {
  const selected = ['wong-jing-commercial-hooks', 'johnnie-to-staging'];
  const source = await loadSuperDirectorSource(root, { latestMessage: 'Fantasi wuxia', workflow: 'storyboard', superDirectorSkills: selected });
  expect(source.names).toContain('super-director/wong-jing-commercial-hooks');
  expect(source.names).toContain('super-director/johnnie-to-staging');
  expect(source.names).not.toContain('super-director/tsui-hark-fantasy-action');
  expect(source.text).toContain('PILIHAN MANUAL PENGGUNA');
  expect(source.text).toContain('skills/wong-jing-commercial-hooks/references/method.md');
});

test('manual selection loads all five chosen director lenses', async () => {
  const selected = ['wong-jing-commercial-hooks', 'ang-lee-emotional-realism', 'johnnie-to-staging', 'peter-pau-cinematography', 'wong-kar-wai-emotion'];
  const source = await loadSuperDirectorSource(root, { superDirectorSkills: selected });
  expect(source.names.slice(2)).toEqual(selected.map(name => `super-director/${name}`));
});

test('Horror adds suspense beyond five manual lenses and removes it when preset changes', async () => {
  const selected = ['wong-jing-commercial-hooks', 'ang-lee-emotional-realism', 'johnnie-to-staging', 'peter-pau-cinematography', 'wong-kar-wai-emotion'];
  const horror = await loadSuperDirectorSource(root, { lighting: 'horror', workflow: 'storyboard', superDirectorSkills: selected });
  expect(horror.names).toEqual(['super-director/cinema-director', 'super-director/ai-short-drama-director-kit', ...selected.map(name => `super-director/${name}`), 'drado/hitchcock-suspense']);
  expect(horror.text).toContain('HORROR SOURCE: skills/hitchcock-suspense/SKILL.md');
  for (const concept of ['Dread', 'Off-screen threat', 'Information asymmetry', 'Scare timing', 'False safety']) expect(horror.text).toContain(concept);
  const drama = await loadSuperDirectorSource(root, { lighting: 'drama', superDirectorSkills: selected });
  expect(drama.names).not.toContain('drado/hitchcock-suspense');
  expect(drama.text).not.toContain('HORROR SOURCE:');
  expect(validSuperDirectorSkills([...selected, 'hitchcock-suspense'])).toBe(false);
});

test('manual selection accepts at most five distinct selectable skills', () => {
  expect(validSuperDirectorSkills([])).toBe(true);
  expect(validSuperDirectorSkills(['wong-jing-commercial-hooks', 'ang-lee-emotional-realism'])).toBe(true);
  expect(validSuperDirectorSkills(['wong-jing-commercial-hooks', 'wong-jing-commercial-hooks'])).toBe(false);
  expect(validSuperDirectorSkills(['cinema-director'])).toBe(false);
  expect(validSuperDirectorSkills(['wong-jing-commercial-hooks', 'ang-lee-emotional-realism', 'johnnie-to-staging', 'peter-pau-cinematography', 'wong-kar-wai-emotion'])).toBe(true);
  expect(validSuperDirectorSkills(['wong-jing-commercial-hooks', 'ang-lee-emotional-realism', 'johnnie-to-staging', 'peter-pau-cinematography', 'wong-kar-wai-emotion', 'tsui-hark-fantasy-action'])).toBe(false);
});
