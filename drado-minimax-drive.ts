import { readFile } from 'node:fs/promises';

export type MinimaxDriveConfig = {
  apiKeyPath: string;
  instanceId: string;
  connectionName: string;
  folderPath: string;
  folderUrl: string;
  sshHost: string;
  sshPort: number;
  sshKeyPath: string;
  sshKnownHostsPath?: string;
};

type PreparedVideo = { id: string; resolution: '720p' | '1080p'; width: number; height: number; size: number; ready_dir: string; frame_path: string | null; frame_error: string | null };
const VIDEO_ID = /^video_gen_[0-9a-f]{32}$/;
const VAST_API = 'https://console.vast.ai';

async function apiKey(config: MinimaxDriveConfig): Promise<string> {
  const key = (Bun.env.VAST_API_KEY || await readFile(config.apiKeyPath, 'utf8')).trim();
  if (!key) throw new Error('Vast API key kosong.');
  return key;
}

async function vastRequest(config: MinimaxDriveConfig, path: string, body?: unknown): Promise<any> {
  const response = await fetch(`${VAST_API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${await apiKey(config)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => ({})) as any;
  if (!response.ok || data.success === false) throw new Error(`Vast Cloud Copy gagal (HTTP ${response.status}): ${String(data.msg || data.error || 'respons tidak valid').slice(0, 350)}`);
  return data;
}

async function ssh(config: MinimaxDriveConfig, remoteCommand: string, signal?: AbortSignal, timeoutMs = 120_000): Promise<Buffer> {
  const proc = Bun.spawn(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', ...(config.sshKnownHostsPath ? ['-o', `UserKnownHostsFile=${config.sshKnownHostsPath}`, '-o', 'StrictHostKeyChecking=yes'] : []), '-i', config.sshKeyPath, '-p', String(config.sshPort), `root@${config.sshHost}`, remoteCommand], {
    stdout: 'pipe', stderr: 'pipe', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  });
  const [output, error, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`Persiapan file di GPU gagal: ${error.trim().slice(-350) || `ssh exit ${code}`}`);
  return Buffer.from(output);
}

export async function prepareH3OnGpu(config: MinimaxDriveConfig, videoId: string, seconds = 10, resolution: '720p' | '1080p' = '720p', crf: 18 | 20 | 23 = 18, signal?: AbortSignal): Promise<PreparedVideo> {
  if (!VIDEO_ID.test(videoId)) throw new Error('ID video H3 tidak valid untuk Cloud Copy.');
  const output = await ssh(config, `python3 /workspace/h3/proxy/prepare_h3_drive_video.py ${videoId} ${seconds === 2 ? 2 : 0} ${resolution} ${crf}`, signal, 650_000);
  const line = output.toString('utf8').trim().split('\n').at(-1) || '';
  let prepared: PreparedVideo;
  try { prepared = JSON.parse(line) as PreparedVideo; }
  catch { throw new Error('GPU tidak mengembalikan metadata file yang valid.'); }
  const expected = resolution === '1080p' ? [1088, 1920] : [768, 1344];
  if (prepared.id !== videoId || prepared.resolution !== resolution || prepared.width !== expected[0] || prepared.height !== expected[1] || prepared.ready_dir !== `/workspace/h3/proxy/drive-ready/${videoId}` || !Number.isSafeInteger(prepared.size) || prepared.size < 12) throw new Error('File fisik di GPU belum siap untuk Drive pada resolusi yang dipilih.');
  return prepared;
}

export async function fetchH3EndFrame(config: MinimaxDriveConfig, videoId: string, signal?: AbortSignal): Promise<Buffer> {
  if (!VIDEO_ID.test(videoId)) throw new Error('ID video H3 tidak valid.');
  const image = await ssh(config, `cat /workspace/h3/proxy/endframes/${videoId}.jpg`, signal);
  if (image.length < 100 || image[0] !== 0xff || image[1] !== 0xd8 || image[image.length - 2] !== 0xff || image[image.length - 1] !== 0xd9) throw new Error('Frame akhir dari GPU bukan JPEG yang lengkap.');
  return image;
}

export async function startH3DriveCopy(config: MinimaxDriveConfig, videoId: string): Promise<{ copyId: number; logUrl: string }> {
  if (!VIDEO_ID.test(videoId)) throw new Error('ID video H3 tidak valid untuk Cloud Copy.');
  const connections = await vastRequest(config, '/api/v0/users/cloud_integrations/');
  if (!Array.isArray(connections)) throw new Error('Daftar koneksi Drive Vast tidak valid.');
  const matching = connections.filter(item => item?.cloud_type === 'drive' && item.name === config.connectionName);
  if (matching.length !== 1 || !Number.isSafeInteger(matching[0].id)) throw new Error(`Koneksi Google Drive Vast “${config.connectionName}” harus tersedia tepat satu.`);
  const response = await vastRequest(config, '/api/v0/commands/rclone', {
    instance_id: config.instanceId,
    src: `/workspace/h3/proxy/drive-ready/${videoId}`,
    // Vast Cloud Copy synchronizes directories, so isolate each video to preserve older files.
    dst: `${config.folderPath.replace(/\/+$/, '')}/${videoId}`,
    selected: String(matching[0].id),
    transfer: 'Instance To Cloud',
    flags: [],
  });
  if (!Number.isSafeInteger(response.copy_id)) throw new Error('Vast menerima Cloud Copy tanpa ID tugas.');
  const logUrl = new URL(String(response.result_url || ''));
  if (logUrl.protocol !== 'https:' || logUrl.hostname !== 's3.amazonaws.com' || !logUrl.pathname.startsWith('/public.vast.ai/instance_logs/')) throw new Error('URL log Cloud Copy dari Vast tidak valid.');
  return { copyId: response.copy_id, logUrl: logUrl.toString() };
}

export async function vastCopyStatus(config: MinimaxDriveConfig): Promise<string> {
  const response = await vastRequest(config, '/api/v1/instances/');
  const instance = Array.isArray(response.instances) ? response.instances.find((item: any) => String(item.id) === config.instanceId) : undefined;
  if (!instance) throw new Error(`Instance Vast ${config.instanceId} tidak ditemukan.`);
  return String(instance.status_msg || '');
}

export async function waitH3DriveCopy(config: MinimaxDriveConfig, previousStatus: string, logUrl: string, expectedBytes: number): Promise<void> {
  const started = Date.now();
  let observedNewStatus = false;
  let observedCurrentLog = false;
  while (Date.now() - started < 600_000) {
    await new Promise(resolve => setTimeout(resolve, 2_000));
    if (!observedCurrentLog) {
      const log = await fetch(logUrl, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
      if (log?.ok) observedCurrentLog = (await log.text()).includes(`(${expectedBytes} Bytes)`);
    }
    const status = await vastCopyStatus(config);
    if (status !== previousStatus) observedNewStatus = true;
    if (observedNewStatus && /Copy Error:/i.test(status)) throw new Error(`Unggah ke Google Drive gagal: ${status.replace(/\s+/g, ' ').slice(0, 350)}`);
    if (!observedCurrentLog || !/Cloud Copy Operation Complete/i.test(status)) continue;
    if (observedNewStatus) return;
    // Vast can finish an unchanged sync before status polling sees any transition.
    // Its new signed log identifies this copy, while status_msg remains "Complete"
    // from the previous copy. Allow time for a newly started transfer to surface.
    if (Date.now() - started >= 30_000) return;
  }
  throw new Error('Vast belum mengonfirmasi unggahan Drive dalam 10 menit. Periksa Cloud Copy di Vast sebelum mengulang.');
}
