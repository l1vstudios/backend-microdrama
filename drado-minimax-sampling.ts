import type { MinimaxDriveConfig } from './drado-minimax-drive';

export type H3SamplingProgress = { step: number; total: number };

/** tqdm writes carriage returns; the first status GET after 0/N identifies its job. */
export function parseH3SamplingLog(log: string, videoId: string): H3SamplingProgress | undefined {
  if (!/^video_gen_[0-9a-f]{32}$/.test(videoId)) return;
  const clean = log.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '\n');
  const starts = [...clean.matchAll(/(?:^|\n)\s*0%\|[^\n]{0,80}?\b0\/(\d{1,3})\b/g)];
  for (let index = starts.length - 1; index >= 0; index--) {
    const start = starts[index].index!;
    const end = index + 1 < starts.length ? starts[index + 1].index! : clean.length;
    const segment = clean.slice(start, end);
    const firstStep = /\b(?:[1-9]\d?|100)%\|[^\n]{0,80}?\b\d+\/\d+\b/.exec(segment)?.index ?? segment.length;
    const beforeFirstStep = segment.slice(0, Math.min(firstStep, 12_000));
    const firstJob = /GET \/v1\/videos\/(video_gen_[0-9a-f]{32})(?:\s|\?)/.exec(beforeFirstStep)?.[1];
    if (firstJob !== videoId) continue;
    const total = Number(starts[index][1]);
    if (total < 1 || total > 100) return;
    const samples = [...segment.matchAll(/\b(?:\d{1,3})%\|[^\n]{0,80}?\b(\d{1,3})\/(\d{1,3})\b/g)]
      .map(match => ({ step: Number(match[1]), total: Number(match[2]) }))
      .filter(sample => sample.total === total && sample.step >= 0 && sample.step <= total);
    return samples.at(-1);
  }
}

/** Read only a bounded tail of the GPU log; never touch the running worker. */
export async function readH3SamplingLog(config: MinimaxDriveConfig): Promise<string> {
  const filter = `from pathlib import Path
import re
log = Path('/workspace/h3/autostart.log').read_bytes()[-131072:].decode('utf-8', 'replace').replace('\\r', '\\n')
need_id = False
for line in log.splitlines():
    zero = re.search(r'\\b0%\\|[^\\n]{0,80}?\\b0/\\d{1,3}\\b', line)
    if zero:
        print(zero.group(0))
        need_id = True
    if need_id:
        job = re.search(r'GET /v1/videos/(video_gen_[0-9a-f]{32})', line)
        if job:
            print('GET /v1/videos/' + job.group(1) + ' ')
            need_id = False
    step = re.search(r'\\b(?:[1-9]\\d?|100)%\\|[^\\n]{0,80}?\\b[1-9]\\d*/\\d{1,3}\\b', line)
    if step:
        print(step.group(0))`;
  const command = `python3 -c 'import base64; exec(base64.b64decode("${Buffer.from(filter).toString('base64')}"))'`;
  const proc = Bun.spawn(['ssh', '-C', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-i', config.sshKeyPath, '-p', String(config.sshPort), `root@${config.sshHost}`, command], {
    stdout: 'pipe', stderr: 'pipe', signal: AbortSignal.timeout(25_000),
  });
  const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) throw new Error('Log sampling GPU belum dapat dibaca.');
  return output;
}
