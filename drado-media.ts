import { Hono } from 'hono';
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { calculateCost, costTotals, pricingFor, responseUsage } from './drado-cost';
import type { MediaCost } from './drado-cost';
import { defaultEngines, generateHermesImage, hermesImageAvailable, generateOmnirouteImage } from './drado-engines';
import type { Engine, Engines, HermesImageConfig, OmnirouteImageConfig } from './drado-engines';
import { confirmHanomanGeneration, generateHanomanImage, generateHanomanVideo, isHanomanAvailable } from './drado-hanoman';
import type { HanomanConfig } from './drado-hanoman';
import { MINIMAX_H3_MODEL, minimaxH3Available, streamMinimaxH3Video, submitMinimaxH3Video, waitMinimaxH3Video } from './drado-minimax-h3';
import { withMinimaxH3References } from './drado-minimax-reference';
import { parseH3SamplingLog, readH3SamplingLog } from './drado-minimax-sampling';
import { fetchH3EndFrame, prepareH3OnGpu, startH3DriveCopy, vastCopyStatus, waitH3DriveCopy } from './drado-minimax-drive';
import type { MinimaxH3Config } from './drado-minimax-h3';
import type { MinimaxDriveConfig } from './drado-minimax-drive';
import { buildModelAdaptedPrompt } from './drado-model-rules';
import { renderPromptWithoutCameraGear } from './drado-camera-metadata';
import { omniPhysicalContinuityGate } from './drado-omni-output';
import { omniSpeakerTurnGate } from './drado-speaker-lock';
import { ensureOmniEmotionalCausalityLock } from './drado-emotional-causality';
import { ensureOmniOnePassDeliveryLock, ensureOmniVideoIntegrityGate, sanitizeOmniAudioPrompt } from './drado-video-integrity';
import { characterMasterFiveViewGate, storyboardCharacterMasterGate } from './drado-character-master-rules';
import { plannedMinimaxShotSeconds, plannedShotSeconds, validateTimedDialogue } from './drado-shot-duration';
import { nanoMasterReferenceGate, omniMasterReferenceGate } from './drado-master-reference';
import { masterSections } from './drado-history';
import { compileMinimaxFirstFramePrompt, minimaxShotMasterIds, minimaxVisibleCharacterIds } from './drado-minimax-prompt';
import { compileOrganicVideoPrompt, videoPromptMode } from './drado-organic-video';
import type { VideoPromptMode } from './drado-organic-video';
type SessionSource = { title?: string; lighting?: string; workflow?: string; engines?: Engines; messages: { id: string; role: string; content?: string }[] };
export type MediaConfig = { apiKey: string; baseUrl: string; imageModel: string; videoModel: string; videoPromptMode?: VideoPromptMode; hermesImage?: HermesImageConfig; omniroute?: OmnirouteImageConfig; hanoman?: HanomanConfig; minimaxH3?: MinimaxH3Config; minimaxDrive?: MinimaxDriveConfig };
type Job = { id: string; sessionId: string; messageId: string; targetId: string; assetId?: string; kind: 'image' | 'video'; status: 'running' | 'completed' | 'failed'; awaitingConfirmation?: boolean; model: string; engine?: Engine; source?: 'upload'; aspectRatio: string; resolution?: '720p' | '1080p'; seconds?: number; seed?: number; h3Crf?: 18 | 20 | 23; imageSize?: '1K' | '2K'; size?: string; width?: number; height?: number; upscaled?: boolean; prompt: string; flowReferences?: string[]; mimeType?: string; filename?: string; error?: string; warning?: string; createdAt: string; cost?: MediaCost; usageFinal?: boolean; providerReference?: string; providerStatus?: 'queued' | 'in_progress' | 'completed'; providerProgress?: number; driveStatus?: 'pending' | 'preparing' | 'uploading' | 'completed' | 'failed'; driveError?: string; driveCopyId?: number; driveUrl?: string };
const assetIds = (prompt: string) => [...new Set((prompt.match(/\b(?:CHAR|LOC|PROP)_[A-Z0-9_]+\b/g) || []).filter(id => !/^(?:CHAR|LOC|PROP)_(?:ID|NAMA|NAME|OWNER|STATE)$/.test(id)))];
const storyboardId = (prompt: string) => /\bSTORYBOARD_ID:\s*(STORYBOARD_EP\d+_C\d+_01)\b/i.exec(prompt)?.[1];
const hardenOmniPrompt = (prompt: string) => ensureOmniVideoIntegrityGate(ensureOmniEmotionalCausalityLock(ensureOmniOnePassDeliveryLock(sanitizeOmniAudioPrompt(prompt))));
function compileOmniShot(input: { prompt: string; seconds?: number; aspectRatio: string; storyboard: boolean; lighting?: string; referenceIds: string[]; storyboardId?: string }) {
  return compileOrganicVideoPrompt({
    prompt: input.prompt,
    duration: input.seconds || Number(/\b(?:DURATION(?:\s*&\s*FORMAT)?|DURASI|CLIP_DURATION)\s*:\s*(2|4|6|8|10)(?:\s*(?:s|seconds|detik)\b|\b)/i.exec(input.prompt)?.[1]) || (input.storyboard ? 10 : NaN),
    aspectRatio: input.aspectRatio,
    storyboard: input.storyboard,
    visualStyle: input.lighting === 'anime' ? 'anime' : input.lighting === 'fantasy' ? 'fantasy' : 'photoreal',
    referenceIds: input.referenceIds,
    storyboardId: input.storyboardId,
  });
}
async function uploadedImage(file: unknown) {
  if (!(file instanceof File) || file.size < 32 || file.size > 20 * 1024 * 1024) return undefined;
  const bytes = Buffer.from(await file.arrayBuffer());
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  return png ? { bytes, mimeType: 'image/png', ext: 'png' } : jpeg ? { bytes, mimeType: 'image/jpeg', ext: 'jpg' } : webp ? { bytes, mimeType: 'image/webp', ext: 'webp' } : undefined;
}
function hanomanReferenceName(job?: Job): string | undefined {
  if (!job || job.engine !== 'hanoman' || job.kind !== 'image' || job.status !== 'completed') return undefined;
  if (job.assetId) return /(?:^|:)(?:master|0)$/i.test(job.targetId) || job.targetId === job.assetId ? job.assetId : `${job.assetId}_${job.targetId.split(':').pop()}`;
  const storyboard = /\bSTORYBOARD_ID:\s*(STORYBOARD_EP\d+_C\d+_01)\b/i.exec(job.prompt)?.[1];
  if (storyboard) return storyboard;
  if (job.targetId.startsWith('shot:')) return `shot_${job.targetId.split(':')[1]}_image`;
  return undefined;
}
function previousStoryboardImage(jobs: Job[], input: { messageId: string; targetId: string; aspectRatio: string; prompt: string }): Job | undefined {
  const shot = /^shot:(\d+)$/.exec(input.targetId);
  const board = /\bSTORYBOARD_ID:\s*STORYBOARD_EP(\d+)_C(\d+)_01\b/i.exec(input.prompt);
  const source = /\bCONTINUITY SOURCE:\s*previous storyboard S(\d+) Panel 5\b/i.exec(input.prompt);
  if (!shot || !board || !source || /\bCONTINUITY BREAK\b/i.test(input.prompt) || Number(source[1]) !== Number(shot[1]) - 1) return undefined;
  const priorBoardPattern = Number(board[2]) > 1
    ? new RegExp(`\\bSTORYBOARD_ID:\\s*STORYBOARD_EP${board[1]}_C${String(Number(board[2]) - 1).padStart(board[2].length, '0')}_01\\b`, 'i')
    : Number(board[1]) > 1
      ? new RegExp(`\\bSTORYBOARD_ID:\\s*STORYBOARD_EP${String(Number(board[1]) - 1).padStart(board[1].length, '0')}_C\\d+_01\\b`, 'i')
      : undefined;
  if (!priorBoardPattern) return undefined;
  const candidates = jobs.filter(job => job.targetId === `shot:${Number(shot[1]) - 1}` && job.kind === 'image' && job.status === 'completed' && job.aspectRatio === input.aspectRatio && priorBoardPattern.test(job.prompt));
  return candidates.find(job => job.messageId === input.messageId) || candidates[0];
}
export function createMediaRouter(options: { directory: string; getSession: (id: string) => SessionSource | undefined; config?: MediaConfig }) {
  const directory = join(options.directory, 'generated'); mkdirSync(directory, { recursive: true });
  const db = new Database(join(options.directory, 'generated.sqlite'), { create: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run('CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, data TEXT NOT NULL)');
  db.run('CREATE INDEX IF NOT EXISTS media_session ON media(session_id)');
  db.run('CREATE TABLE IF NOT EXISTS media_costs (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  const read = (id: string): Job | undefined => { const row = db.query('SELECT data FROM media WHERE id = ?').get(id) as { data: string } | null; return row ? JSON.parse(row.data) : undefined; };
  const list = (id?: string): Job[] => (id ? db.query('SELECT data FROM media WHERE session_id = ? ORDER BY rowid DESC').all(id) : db.query('SELECT data FROM media').all()).map((row: any) => JSON.parse(row.data));
  const publicJob = ({ filename, prompt, flowReferences, usageFinal, ...job }: Job) => ({ ...job, cost: job.cost || calculateCost(job.kind), url: job.status === 'completed' && !(job.kind === 'video' && job.engine === 'minimax_h3') ? `/api/drado/sessions/${job.sessionId}/media/${job.id}/content` : undefined });
  type LedgerJob = ReturnType<typeof publicJob> & { projectTitle: string };
  const record = (job: Job, initial = false) => {
    const entry: LedgerJob = { ...publicJob(job), projectTitle: options.getSession(job.sessionId)?.title || 'Proyek dihapus' };
    db.query(`INSERT OR ${initial ? 'IGNORE' : 'REPLACE'} INTO media_costs (id, data) VALUES (?, ?)`).run(job.id, JSON.stringify(entry));
  };
  const save = db.transaction((job: Job) => {
    job.cost = job.source === 'upload' ? { currency: 'USD', usdMicros: 0, status: 'estimated', note: 'Gambar diunggah; tidak ada biaya generasi.' } : job.engine === 'hermes' || job.engine === 'omniroute' || job.engine === 'hanoman' || job.engine === 'minimax_h3' ? { currency: 'USD', usdMicros: null, status: job.status === 'running' ? 'pending' : 'unavailable', note: job.engine === 'minimax_h3' ? 'Biaya MiniMax H3 termasuk sewa server dan tidak dihitung per request di backend.' : job.engine === 'hanoman' ? 'Generasi Hanoman diproses otomatis via Google Flow.' : job.engine === 'omniroute' ? 'Biaya Omniroute dikelola oleh server Omniroute.' : 'Biaya image ChatGPT via Hermes tidak dilaporkan oleh plugin OAuth. Periksa penggunaan akun ChatGPT.' } : calculateCost(job.kind, job.cost?.pricing, job.cost?.usage, job.usageFinal, job.status === 'running');
    db.query('INSERT OR REPLACE INTO media (id, session_id, data) VALUES (?, ?, ?)').run(job.id, job.sessionId, JSON.stringify(job));
    record(job);
  });
  // Preserve usage/cost history even when its project and generated files are removed.
  for (const job of list()) record(job, true);
  const active = new Map<string, AbortController>(); let closed = false;
  const router = new Hono(); const config = options.config;
  const driveQueue: string[] = [];
  let driveRunning = false;
  async function processDriveQueue() {
    if (driveRunning || closed) return;
    driveRunning = true;
    try {
      while (driveQueue.length && !closed) {
        const id = driveQueue.shift()!;
        const job = read(id);
        if (!job || job.engine !== 'minimax_h3' || job.status !== 'completed' || !job.providerReference || job.driveStatus === 'completed') continue;
        try {
          if (!config?.minimaxDrive) throw new Error('Konfigurasi Google Drive MiniMax belum tersedia.');
          if (closed) return;
          job.driveStatus = 'preparing'; delete job.driveError; save(job);
          let prepared;
          for (let attempt = 0; attempt < 4; attempt++) {
            try { prepared = await prepareH3OnGpu(config.minimaxDrive, job.providerReference, job.seconds, job.resolution, job.h3Crf); break; }
            catch (error) { if (attempt === 3) throw error; await new Promise(resolve => setTimeout(resolve, 5_000)); }
          }
          if (closed) return;
          job.width = prepared!.width; job.height = prepared!.height; job.upscaled = false; save(job);
          if (prepared?.frame_path && /^shot:\d+$/.test(job.targetId) && !list(job.sessionId).some(candidate => candidate.targetId === `${job.targetId}:endframe` && candidate.kind === 'image' && candidate.status === 'completed' && candidate.prompt === `Last frame of ${job.targetId} (${job.providerReference})`)) {
            try {
              const image = await fetchH3EndFrame(config.minimaxDrive, job.providerReference);
              const frameName = `${job.id}_endframe.jpg`;
              await Bun.write(join(directory, frameName), image);
              if (!closed) save({ id: crypto.randomUUID(), sessionId: job.sessionId, messageId: job.messageId, targetId: `${job.targetId}:endframe`, kind: 'image', status: 'completed', model: 'Video end frame', engine: 'minimax_h3', aspectRatio: job.aspectRatio, prompt: `Last frame of ${job.targetId} (${job.providerReference})`, mimeType: 'image/jpeg', filename: frameName, createdAt: new Date().toISOString() });
            } catch (error) { if (!closed) { job.warning = `Frame akhir untuk kontinuitas belum tersedia: ${error instanceof Error ? error.message : 'gagal diambil'}`; save(job); } }
          } else if (prepared?.frame_error && !closed) { job.warning = `Frame akhir untuk kontinuitas belum tersedia: ${prepared.frame_error}`; save(job); }
          if (closed) return;
          const priorStatus = await vastCopyStatus(config.minimaxDrive);
          const copy = await startH3DriveCopy(config.minimaxDrive, job.providerReference);
          job.driveCopyId = copy.copyId;
          if (closed) return;
          job.driveStatus = 'uploading'; save(job);
          await waitH3DriveCopy(config.minimaxDrive, priorStatus, copy.logUrl, prepared!.size);
          if (closed) return;
          job.driveStatus = 'completed'; job.driveUrl = config.minimaxDrive.folderUrl; save(job);
        } catch (error) {
          if (!closed) { job.driveStatus = 'failed'; job.driveError = error instanceof Error ? error.message : 'Unggah Google Drive gagal.'; save(job); }
        }
      }
    } finally { driveRunning = false; }
  }
  function enqueueDrive(job: Job) {
    if (job.engine !== 'minimax_h3' || !job.providerReference || driveQueue.includes(job.id)) return;
    driveQueue.push(job.id);
    void processDriveQueue();
  }
  const hanomanQueue: Array<{ job: Job; referenceIds: string[]; anchorId?: string }> = [];
  let hanomanRunning = false;
  async function processHanomanQueue() {
    if (hanomanRunning || closed) return;
    hanomanRunning = true;
    try {
      while (hanomanQueue.length > 0 && !closed) {
        const next = hanomanQueue.shift()!;
        const current = read(next.job.id);
        if (!current || current.status !== 'running') continue;
        await generate(next.job, next.referenceIds, next.anchorId);
      }
    } finally {
      hanomanRunning = false;
    }
  }
  function enqueueHanoman(job: Job, referenceIds: string[], anchorId?: string) {
    hanomanQueue.push({ job, referenceIds, anchorId });
    void processHanomanQueue();
  }
  for (const job of list()) if (job.status === 'running') { job.status = 'failed'; job.error = 'Backend dimulai ulang sebelum hasil tersimpan. Periksa provider sebelum generate ulang.'; save(job); }
  for (const job of list()) if (job.engine === 'minimax_h3' && job.status === 'completed' && job.providerReference && job.driveStatus && job.driveStatus !== 'completed' && job.driveStatus !== 'failed') enqueueDrive(job);
  async function imageData(job: Job) {
    if (!job.filename || !job.mimeType) throw new Error('File referensi belum tersedia.');
    return { mimeType: job.mimeType, data: Buffer.from(await Bun.file(join(directory, job.filename)).arrayBuffer()).toString('base64') };
  }
  async function generate(job: Job, referenceIds: string[], anchorId?: string) {
    const controller = new AbortController(); active.set(job.id, controller);
    const manualStoryboard = job.engine === 'hanoman' && job.kind === 'image' && options.getSession(job.sessionId)?.workflow === 'storyboard' && /^shot:\d+$/.test(job.targetId);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(job.engine === 'minimax_h3' ? 7250000 : manualStoryboard ? 3900000 : 600000)]);
    const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': config!.apiKey };
    const base = config!.baseUrl.replace(/\/+$/, '');
    const storyboardVideo = job.kind === 'video' && options.getSession(job.sessionId)?.workflow === 'storyboard';
    const storyboardImage = job.kind === 'image' && options.getSession(job.sessionId)?.workflow === 'storyboard' && /^shot:\d+$/.test(job.targetId);
    const characterMasterImage = job.kind === 'image' && Boolean(job.assetId?.startsWith('CHAR_')) && (/(?:^|:)(?:master|0)$/i.test(job.targetId) || job.targetId === job.assetId);
    const imageLocks = [
      ...(characterMasterImage && !job.prompt.includes('CHARACTER_MASTER_FIVE_VIEW_LOCK_V1:') ? [characterMasterFiveViewGate] : []),
      ...(storyboardImage && !job.prompt.includes('STORYBOARD_CHARACTER_MASTER_BINDING_V1:') ? [storyboardCharacterMasterGate] : []),
    ];
    const imagePrompt = imageLocks.length ? `${imageLocks.join('\n\n')}\n\n${job.prompt}` : job.prompt;
    const shotImage = job.kind === 'image' && /^shot:\d+(?::keyframe)?$/.test(job.targetId);
    const shotReferenceLock = shotImage && !storyboardImage ? `${nanoMasterReferenceGate}\n\n` : '';
    const omniReferenceLock = job.kind === 'video' && job.engine !== 'minimax_h3' && !job.prompt.includes('OMNI_MASTER_REFERENCE_LOCK_V1:') ? `${omniMasterReferenceGate}\n\n` : '';
    const anchorPrompt = anchorId ? read(anchorId)?.prompt || '' : '';
    const videoAssetIds = job.kind === 'video' ? job.engine === 'minimax_h3' ? minimaxShotMasterIds(job.prompt) : assetIds(`${anchorPrompt}\n${job.prompt}`) : [];
    const videoMasterSpecs = videoAssetIds.map(assetId => {
      const master = list(job.sessionId).find(candidate => candidate.assetId === assetId && candidate.kind === 'image' && candidate.status === 'completed' && (/(?:^|:)(?:master|0)$/i.test(candidate.targetId) || candidate.targetId === assetId));
      return master ? `${assetId}: ${master.prompt.replace(/\s+/g, ' ').slice(0, 1400)}` : '';
    }).filter(Boolean);
    const videoMasterManifest = videoMasterSpecs.length ? `CANONICAL GENERATED MASTER SPECIFICATIONS (use only for their named IDs; compare the attached image before accepting it):\n${videoMasterSpecs.join('\n')}\n\n` : '';
    const missingSpeakerLock = job.kind === 'video' && job.engine !== 'minimax_h3' && !job.prompt.includes('OMNI_SPEAKER_TURN_LOCK_V1:') ? `${omniSpeakerTurnGate}\n\n` : '';
    const videoPrompt = job.kind === 'video' && job.engine !== 'minimax_h3' ? hardenOmniPrompt(imagePrompt) : imagePrompt;
    const organic = job.kind === 'video' && (job.engine === 'gemini' || job.engine === 'hanoman') && videoPromptMode(config?.videoPromptMode) === 'ORGANIC'
      ? compileOmniShot({
        prompt: renderPromptWithoutCameraGear(sanitizeOmniAudioPrompt(job.prompt), false),
        seconds: job.seconds,
        aspectRatio: job.aspectRatio,
        storyboard: storyboardVideo,
        lighting: options.getSession(job.sessionId)?.lighting,
        referenceIds: videoAssetIds,
        storyboardId: storyboardId(`${anchorPrompt}\n${job.prompt}`),
      }) : undefined;
    if (organic && !organic.valid) {
      job.warning = `ORGANIC compilation failed validation (${organic.reason}); LEGACY prompt used.`;
      save(job);
    }
    const generationPrompt = job.kind === 'video' && job.engine === 'minimax_h3'
      ? compileMinimaxFirstFramePrompt(renderPromptWithoutCameraGear(job.prompt, false), job.seconds || 10, minimaxVisibleCharacterIds(job.prompt), Boolean(anchorId))
      : organic?.valid ? hardenOmniPrompt(organic.prompt)
      : `${omniReferenceLock}${missingSpeakerLock}${videoMasterManifest}${storyboardVideo ? `${omniPhysicalContinuityGate}\n\nThe attached five-panel image is a STORYBOARD REFERENCE, not a start frame or a five-person composite. Read cards by printed panel number as successive moments of the same cast in one physical stall. Show exactly one instance of each visible character at any instant; never copy a person from another card into the frame. Follow the video's fixed camera and cast limits when specified, even if the planning board depicts alternate angles. Any dialogue printed on a card and again in its timeline represents one audio event, not two. Speak each unique LINE_ID only once in its non-overlapping window, using only its named SPEAKER_ID/VOICE_ID; all other characters stay vocally silent and do not lip-sync. Never read storyboard labels aloud. Render a single clean ${job.aspectRatio} live-action scene with no grid, labels, captions or text.\n\n` : job.kind === 'video' ? 'The attached image is the start frame for this image-to-video shot.\n\n' : ''}Output frame: ${job.aspectRatio}. Preserve all dialogue and production details.\n\n${shotReferenceLock}${renderPromptWithoutCameraGear(videoPrompt)}`;
    const priorStoryboard = job.kind === 'image' ? referenceIds.map(read).find(ref => ref?.targetId === `shot:${Number(job.targetId.split(':')[1]) - 1}` && ref?.kind === 'image' && /\bSTORYBOARD_ID:\s*STORYBOARD_EP\d+_C\d+_01\b/i.test(ref.prompt)) : undefined;
    const priorEndFrame = job.kind === 'image' && /:keyframe$/.test(job.targetId) ? referenceIds.map(read).find(ref => ref?.targetId.endsWith(':endframe')) : undefined;
    const storyboardContinuityHint = priorEndFrame ? '\n\nVISUAL CONTINUITY: The attached previous video end frame is the actual final image. Preserve its faces, wardrobe, actor and prop positions, set geometry, lighting and eyelines in this new clean first frame. Change camera angle only as directed; render one full-frame image without labels or panels.' : priorStoryboard ? `\n\nVISUAL CONTINUITY REFERENCE: The attached previous five-card storyboard is a physical-state reference. Match ONLY its numbered Panel 5 still to this storyboard's numbered Panel 1 still: same actor identities, set geometry, body/feet/seat contact, prop owner and anatomical hand, eyelines, wardrobe, light direction and shadows. A new camera angle may change screen projection only. Then develop this shot's five new beats; do not copy the previous panel text, poses or entire composition. If the prior image itself has a visible error, it needs correction before treating it as approved continuity.` : '';
    async function request(url: string, body?: unknown) {
      const response = await fetch(url, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}), signal });
      const data: any = await response.json().catch(() => ({}));
      const usage = responseUsage(data, job.kind);
      if (!closed && usage) {
        job.cost = { ...(job.cost || calculateCost(job.kind)), usage };
        job.usageFinal = job.kind === 'image' || ['completed', 'failed', 'cancelled'].includes(data.status);
        if (typeof data.id === 'string') job.providerReference = data.id;
        save(job);
      }
      if (!response.ok) throw new Error(data?.error?.message || `Generator mengembalikan HTTP ${response.status}.`);
      return data;
    }
    try {
      let media: { data: string; mimeType: string; width?: number; height?: number; upscaled?: boolean; warning?: string } | undefined;
      const isAnimePreset = options.getSession(job.sessionId)?.lighting === 'anime';
      const antiAnimeLock = !isAnimePreset
        ? `\n\nVISUAL STYLE & CONTINUITY LOCK:
- Real live-action cinematic drama still, 35mm film photography, authentic natural human skin texture, physical lighting.
- Maintain exact facial structure, hair silhouette, wardrobe colors, and materials matching the master character.
- Strictly forbidden / Negative constraints: NO anime, NO manga, NO cartoon, NO 2D animation, NO comic art, NO stylized illustration, NO 3D render, NO plastic CGI, NO doll-like skin.`
        : '';

      let baseName = '';
      if (job.assetId) {
        const variant = job.targetId?.includes(':') ? job.targetId.split(':').pop() : '';
        baseName = (!variant || variant === 'master') ? job.assetId : `${job.assetId}_${variant}`;
      } else if (job.targetId?.startsWith('shot:')) {
        const parts = job.targetId.split(':');
        baseName = job.kind === 'image' ? storyboardId(job.prompt) || `shot_${parts[1] || '1'}_${parts[2] === 'keyframe' ? 'keyframe' : 'image'}` : `shot_${parts[1] || '1'}_video`;
      }

      if (job.kind === 'image' && job.engine === 'hermes') {
        const references = referenceIds.map(id => join(directory, read(id)!.filename!));
        const referenceLabels = referenceIds.map(id => read(id)?.assetId || (id === priorEndFrame?.id ? 'previous video end frame' : id === priorStoryboard?.id ? 'previous storyboard Panel 5' : '')).filter(Boolean).join(', ');
        media = await generateHermesImage(config!.hermesImage!, { prompt: `${generationPrompt}${storyboardContinuityHint}\n\nAttached project reference images, in order: ${referenceLabels || 'none'}. Preserve exact identity, wardrobe, colors and materials.${antiAnimeLock}`, aspectRatio: job.aspectRatio, references, imageSize: job.imageSize }, signal);
      } else if (job.kind === 'image' && job.engine === 'omniroute') {
        const references = referenceIds.map(id => join(directory, read(id)!.filename!));
        const refList: { assetId: string; prompt: string }[] = [];
        for (const id of referenceIds) {
          const ref = read(id);
          if (ref && ref.assetId && ref.prompt) {
            refList.push({ assetId: ref.assetId, prompt: ref.prompt });
          }
        }
        const adaptedPrompt = buildModelAdaptedPrompt({
          modelId: job.model,
          prompt: imagePrompt,
          references: refList,
          isAnimePreset,
        });

        media = await generateOmnirouteImage(config!.omniroute!, { prompt: `${adaptedPrompt}\n\n${shotReferenceLock}OUTPUT FRAME: ${job.aspectRatio}. Attached references in order: ${referenceIds.map(id => read(id)?.assetId || 'continuity image').join(', ') || 'none'}. Match each reference only to its named ID.`, aspectRatio: job.aspectRatio, size: job.size, references, imageSize: job.imageSize }, signal);
      } else if (job.kind === 'image' && job.engine === 'hanoman') {
        const referenceLabels = [...new Set([...referenceIds.map(id => hanomanReferenceName(read(id)!)).filter((name): name is string => Boolean(name)), ...(job.flowReferences || [])])];
        media = await generateHanomanImage(config?.hanoman, {
          prompt: `${shotReferenceLock}${imagePrompt}${storyboardContinuityHint}`,
          aspectRatio: job.aspectRatio,
          filename: baseName || job.targetId,
          references: referenceLabels,
          model: job.model || 'Nano Banana 2.1',
          ...(storyboardImage ? { confirmationId: job.id, onAwaitingConfirmation: () => {
            if (!closed && job.status === 'running') { job.awaitingConfirmation = true; save(job); }
          } } : {}),
        }, signal);
      } else if (job.kind === 'image') {
        const parts: any[] = [{ text: `${generationPrompt}${storyboardContinuityHint}${antiAnimeLock}` }];
        for (const id of referenceIds) {
          const reference = read(id)!;
          parts.push({ text: reference.id === priorEndFrame?.id ? 'Previous video end frame: preserve physical continuity and identities in this clean first frame, changing only the planned camera angle.' : reference.id === priorStoryboard?.id ? 'Previous storyboard image: use its numbered Panel 5 still as the inherited physical state for current numbered Panel 1 still; use this shot prompt for the new angle and actions.' : `Project reference ${reference.assetId}. Preserve the reference identity, colors, materials and wardrobe.` }, { inlineData: await imageData(reference) });
        }
        const response = await request(`${base}/models/${encodeURIComponent(job.model)}:generateContent`, { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: job.aspectRatio, ...(job.imageSize ? { imageSize: job.imageSize } : {}) } } });
        const inline = response.candidates?.flatMap((c: any) => c.content?.parts || []).map((part: any) => part.inlineData || part.inline_data).find((part: any) => part?.data && (part.mimeType || part.mime_type || '').startsWith('image/'));
        if (inline) media = { data: inline.data, mimeType: inline.mimeType || inline.mime_type };
        else throw new Error(response.promptFeedback?.blockReason || 'Gemini tidak mengembalikan gambar. Periksa prompt dan batasan akun.');
      } else if (job.kind === 'video' && job.engine === 'hanoman') {
        const anchor = anchorId ? read(anchorId) : undefined;
        const anchorRef = anchor ? hanomanReferenceName(anchor) : undefined;
        if (!anchorRef) throw new Error('Gambar referensi video belum tersedia di Google Flow. Generate gambar shot dengan Hanoman terlebih dahulu.');
        media = await generateHanomanVideo(config?.hanoman, {
          prompt: hardenOmniPrompt(organic?.valid ? organic.prompt : job.prompt),
          aspectRatio: job.aspectRatio,
          resolution: job.resolution || '720p',
          filename: baseName || job.targetId,
          references: [anchorRef],
          model: job.model || 'Veo 2',
          durationSeconds: job.seconds || (storyboardVideo ? 10 : 5),
          timeoutSeconds: storyboardVideo ? 600 : 300,
        }, signal);
      } else if (job.kind === 'video' && job.engine === 'minimax_h3') {
        const onUpdate = (state: { id: string; status: 'queued' | 'in_progress' | 'completed'; progress: number }) => {
          if (closed) return;
          job.providerReference = state.id;
          job.providerStatus = state.status;
          job.providerProgress = state.progress;
          save(job);
        };
        if (!job.providerReference) {
          const keyframe = anchorId && read(anchorId);
          if (keyframe && (!keyframe.filename || keyframe.status !== 'completed')) throw new Error('Clean first frame tidak tersedia. Upload ulang atau gunakan master karakter tanpa frame awal.');
          const characters = minimaxVisibleCharacterIds(job.prompt);
          if (!characters.length) throw new Error('Prompt MiniMax perlu CAST CHAR_* dan master karakter yang sudah diunggah.');
          const jobs = list(job.sessionId);
          const masters = characters.map(id => jobs.find(candidate => candidate.assetId === id && candidate.kind === 'image' && candidate.status === 'completed' && candidate.filename && (/(?:^|:)(?:master|0)$/i.test(candidate.targetId) || candidate.targetId === id)));
          const missing = characters.filter((_, index) => !masters[index]);
          if (missing.length) throw new Error(`Master karakter MiniMax belum tersedia: ${missing.join(', ')}.`);
          const sources = [...(keyframe?.filename ? [{ id: 'CLEAN_FIRST_FRAME', path: join(directory, keyframe.filename) }] : []), ...masters.map((master, index) => ({ id: characters[index], path: join(directory, master!.filename!) }))];
          job.providerReference = await withMinimaxH3References(sources, async prepared => submitMinimaxH3Video(config?.minimaxH3, {
            prompt: compileMinimaxFirstFramePrompt(renderPromptWithoutCameraGear(job.prompt, false), job.seconds || 10, prepared.slice(keyframe ? 1 : 0).map(reference => reference.id), Boolean(keyframe)),
            references: prepared,
            size: job.resolution === '1080p' ? '1088x1920' : '768x1344', seconds: job.seconds || 10, seed: job.seed, h3Crf: job.h3Crf,
          }, signal, onUpdate), { faceOnly: true });
          save(job);
        }
        await waitMinimaxH3Video(config?.minimaxH3, job.providerReference, signal, onUpdate);
        if (!closed) {
          job.awaitingConfirmation = false;
          job.status = 'completed';
          job.driveStatus = 'pending';
          delete job.error;
          save(job);
          enqueueDrive(job);
        }
        return;
      } else {
        const anchor = await imageData(read(anchorId!)!);
        let interaction = await request(`${base}/interactions`, {
          model: job.model,
          input: [{ type: 'image', data: anchor.data, mime_type: anchor.mimeType }, { type: 'text', text: generationPrompt }],
          response_format: { type: 'video', aspect_ratio: job.aspectRatio, resolution: job.resolution || '720p' },
          generation_config: { video_config: { task: storyboardVideo ? 'reference_to_video' : 'image_to_video' } },
        });
        for (let count = 0; ['in_progress', 'running', 'pending'].includes(interaction.status) && count < 180; count++) {
          if (!interaction.id) throw new Error('Omni tidak mengembalikan ID proses.');
          await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(new Error('Pemantauan generasi dihentikan.')); };
            const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 5000);
            signal.addEventListener('abort', abort, { once: true });
          });
          interaction = await request(`${base}/interactions/${encodeURIComponent(interaction.id)}`);
        }
        if (interaction.error || ['failed', 'cancelled'].includes(interaction.status)) throw new Error(interaction.error?.message || 'Omni gagal membuat video.');
        // REST responses contain model output in steps; output_video is SDK-only.
        const output = (interaction.steps || []).filter((step: any) => step.type === 'model_output').flatMap((step: any) => step.content || []);
        const video = output.find((part: any) => part.type === 'video' && part.data);
        if (video) media = { data: video.data, mimeType: video.mime_type || 'video/mp4' };
        else throw new Error('Omni tidak mengembalikan file video. Periksa respons atau akses model pada akun Google.');
      }
      const ext = media!.mimeType === 'video/mp4' ? 'mp4' : media!.mimeType === 'image/jpeg' ? 'jpg' : media!.mimeType === 'image/webp' ? 'webp' : media!.mimeType === 'image/png' ? 'png' : null;
      if (!ext) throw new Error('Format hasil generator belum didukung.');
      job.filename = baseName ? `${baseName}_${job.id.slice(0, 8)}.${ext}` : `${job.id}.${ext}`;
      job.mimeType = media!.mimeType;
      if (media!.warning) job.warning = [job.warning, media!.warning].filter(Boolean).join(' ');
      if (media!.width && media!.height) { job.width = media!.width; job.height = media!.height; job.upscaled = media!.upscaled; }
      let fileBuffer: Buffer = Buffer.from(media!.data, 'base64');
      await Bun.write(join(directory, job.filename), fileBuffer);
      if (baseName) {
        await Bun.write(join(directory, `${baseName}.${ext}`), fileBuffer);
      }
      if (!closed) { job.awaitingConfirmation = false; job.status = 'completed'; save(job); }
    } catch (error) {
      if (!closed) { job.awaitingConfirmation = false; job.status = 'failed'; job.error = error instanceof Error ? error.message : 'Generasi gagal.'; save(job); }
    } finally { active.delete(job.id); }
  }
  router.use('*', async (c, next) => { if (!options.getSession(c.req.param('id')!)) return c.json({ ok: false, error: 'Proyek tidak ditemukan.' }, 404); await next(); });
  let samplingLog = '';
  let samplingLogCheckedAt = 0;
  let samplingLogLoading = false;
  router.get('/', c => {
    const jobs = list(c.req.param('id'));
    if (!closed && config?.minimaxDrive && jobs.some(job => job.engine === 'minimax_h3' && job.status === 'running' && job.providerReference) && !samplingLogLoading && Date.now() - samplingLogCheckedAt >= 12_000) {
      samplingLogLoading = true;
      samplingLogCheckedAt = Date.now();
      void readH3SamplingLog(config.minimaxDrive).then(log => { samplingLog = log; }).catch(() => {}).finally(() => { samplingLogLoading = false; });
    }
    return c.json({ ok: true, jobs: jobs.map(job => {
      const exposed = publicJob(job);
      const sample = job.engine === 'minimax_h3' && job.status === 'running' && job.providerReference ? parseH3SamplingLog(samplingLog, job.providerReference) : undefined;
      return sample ? { ...exposed, providerSampleStep: sample.step, providerSampleTotal: sample.total } : exposed;
    }) });
  });
  router.post('/prompt-preview', async c => {
    const body = await c.req.json().catch(() => null) as any;
    const session = options.getSession(c.req.param('id')!);
    if (!body || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 50000 || typeof body.messageId !== 'string' || typeof body.targetId !== 'string' || !/^shot:\d+$/.test(body.targetId) || !session?.messages.some(message => message.id === body.messageId && message.role === 'assistant')) return c.json({ ok: false, error: 'Sumber prompt tidak valid.' }, 400);
    if (body.seconds !== undefined && (!Number.isInteger(body.seconds) || ![2, 4, 6, 8, 10].includes(body.seconds))) return c.json({ ok: false, error: 'Durasi prompt tidak valid.' }, 400);
    if (body.imagePrompt !== undefined && (typeof body.imagePrompt !== 'string' || body.imagePrompt.length > 50000)) return c.json({ ok: false, error: 'Referensi gambar tidak valid.' }, 400);
    if (session.engines?.video === 'minimax_h3') {
      const jobs = list(c.req.param('id'));
      const anchor = jobs.find(job => job.messageId === body.messageId && job.targetId === `${body.targetId}:keyframe` && job.kind === 'image' && job.status === 'completed' && job.filename && job.aspectRatio === '9:16');
      const characters = minimaxVisibleCharacterIds(body.prompt);
      if (!characters.length) return c.json({ ok: false, error: 'Prompt MiniMax perlu CAST CHAR_*.' }, 400);
      try {
        const source = session.messages.find(message => message.id === body.messageId)?.content || '';
        const seconds = plannedMinimaxShotSeconds(body.prompt, source, body.targetId);
        const prompt = compileMinimaxFirstFramePrompt(renderPromptWithoutCameraGear(body.prompt, false), seconds, characters, Boolean(anchor));
        const missing = characters.filter(id => !jobs.some(job => job.assetId === id && job.kind === 'image' && job.status === 'completed' && job.filename && (/(?:^|:)(?:master|0)$/i.test(job.targetId) || job.targetId === id)));
        return c.json({ ok: true, mode: 'MINIMAX_H3', prompt, valid: missing.length === 0, ...(missing.length ? { reason: `Master karakter belum diunggah: ${missing.join(', ')}.` } : {}) });
      } catch (error) { return c.json({ ok: false, error: error instanceof Error ? error.message : 'Prompt MiniMax tidak valid.' }, 400); }
    }
    const mode = session.engines?.video !== 'hanoman' ? videoPromptMode(config?.videoPromptMode) : 'LEGACY';
    if (mode !== 'ORGANIC') return c.json({ ok: true, mode, prompt: body.prompt });
    const anchor = list(c.req.param('id')).find(job => job.messageId === body.messageId && job.targetId === body.targetId && job.kind === 'image' && job.status === 'completed');
    const referenceText = `${body.prompt}\n${anchor?.prompt || body.imagePrompt || ''}`;
    let seconds: number | undefined;
    try { seconds = plannedShotSeconds(body.prompt, session.messages.find(message => message.id === body.messageId)?.content || '', body.targetId) || body.seconds; if (seconds) validateTimedDialogue(body.prompt, seconds); }
    catch (error) { return c.json({ ok: false, error: error instanceof Error ? error.message : 'Durasi shot tidak valid.' }, 400); }
    const result = compileOmniShot({ prompt: renderPromptWithoutCameraGear(sanitizeOmniAudioPrompt(body.prompt), false), seconds, aspectRatio: typeof body.aspectRatio === 'string' && /^\d+:\d+$/.test(body.aspectRatio) ? body.aspectRatio : '9:16', storyboard: session.workflow === 'storyboard', lighting: session.lighting, referenceIds: assetIds(referenceText), storyboardId: storyboardId(referenceText) });
    return c.json({ ok: true, mode, prompt: result.valid ? hardenOmniPrompt(result.prompt) : result.prompt, valid: result.valid, ...(result.reason ? { reason: result.reason } : {}) });
  });
  router.post('/masters/upload', async c => {
    const sessionId = c.req.param('id')!;
    const length = Number(c.req.header('content-length'));
    if (Number.isFinite(length) && length > 21 * 1024 * 1024) return c.json({ ok: false, error: 'Ukuran upload maksimal 20 MB.' }, 413);
    const form = await c.req.formData().catch(() => null);
    const messageId = form?.get('messageId');
    const assetId = form?.get('assetId');
    const file = form?.get('file');
    if (typeof messageId !== 'string' || typeof assetId !== 'string' || !/^(?:CHAR|LOC|PROP)_[A-Z0-9_]+$/.test(assetId)) return c.json({ ok: false, error: 'ID master atau pesan sumber tidak valid.' }, 400);
    const message = options.getSession(sessionId)?.messages.find(item => item.id === messageId && item.role === 'assistant');
    const section = masterSections(message?.content || '').find(item => item.id === assetId);
    if (!section) return c.json({ ok: false, error: 'Master tidak ditemukan pada pesan yang dipilih.' }, 400);
    if (list(sessionId).some(job => job.status === 'running')) return c.json({ ok: false, error: 'Tunggu generasi proyek selesai sebelum mengganti master.' }, 409);
    const image = await uploadedImage(file);
    if (!image) return c.json({ ok: false, error: 'Pilih gambar PNG, JPEG, atau WebP berukuran maksimal 20 MB.' }, 400);
    const id = crypto.randomUUID();
    const filename = `${assetId}_upload_${id}.${image.ext}`;
    const prompt = section.content;
    const job: Job = { id, sessionId, messageId, targetId: `asset:${assetId}:0`, assetId, kind: 'image', status: 'completed', model: 'Uploaded master', source: 'upload', aspectRatio: 'reference', prompt, mimeType: image.mimeType, filename, createdAt: new Date().toISOString() };
    await Bun.write(join(directory, filename), image.bytes);
    try { save(job); } catch (error) { await rm(join(directory, filename), { force: true }); throw error; }
    return c.json({ ok: true, job: publicJob(job) }, 201);
  });
  router.post('/storyboards/upload', async c => {
    const sessionId = c.req.param('id')!;
    const length = Number(c.req.header('content-length'));
    if (Number.isFinite(length) && length > 21 * 1024 * 1024) return c.json({ ok: false, error: 'Ukuran upload maksimal 20 MB.' }, 413);
    const form = await c.req.formData().catch(() => null);
    const messageId = form?.get('messageId');
    const targetId = form?.get('targetId');
    const prompt = form?.get('prompt');
    const file = form?.get('file');
    const session = options.getSession(sessionId);
    if (session?.workflow !== 'storyboard' || typeof messageId !== 'string' || typeof targetId !== 'string' || !/^shot:\d+$/.test(targetId) || typeof prompt !== 'string' || prompt.length > 35000) return c.json({ ok: false, error: 'Sumber storyboard tidak valid.' }, 400);
    const board = storyboardId(prompt);
    const source = session.messages.find(item => item.id === messageId && item.role === 'assistant');
    if (!board || !source?.content?.includes(board)) return c.json({ ok: false, error: 'STORYBOARD_ID tidak ditemukan pada pesan sumber.' }, 400);
    if (list(sessionId).some(job => job.status === 'running')) return c.json({ ok: false, error: 'Tunggu generasi proyek selesai sebelum mengganti storyboard.' }, 409);
    const image = await uploadedImage(file);
    if (!image) return c.json({ ok: false, error: 'Pilih storyboard PNG, JPEG, atau WebP berukuran maksimal 20 MB.' }, 400);
    const id = crypto.randomUUID();
    const filename = `${board}_upload_${id}.${image.ext}`;
    const job: Job = { id, sessionId, messageId, targetId, kind: 'image', status: 'completed', model: 'Uploaded storyboard', source: 'upload', aspectRatio: '9:16', prompt, mimeType: image.mimeType, filename, createdAt: new Date().toISOString() };
    await Bun.write(join(directory, filename), image.bytes);
    try { save(job); } catch (error) { await rm(join(directory, filename), { force: true }); throw error; }
    return c.json({ ok: true, job: publicJob(job) }, 201);
  });
  router.post('/keyframes/upload', async c => {
    const sessionId = c.req.param('id')!;
    const length = Number(c.req.header('content-length'));
    if (Number.isFinite(length) && length > 21 * 1024 * 1024) return c.json({ ok: false, error: 'Ukuran upload maksimal 20 MB.' }, 413);
    const form = await c.req.formData().catch(() => null);
    const messageId = form?.get('messageId');
    const targetId = form?.get('targetId');
    const prompt = form?.get('prompt');
    const source = options.getSession(sessionId)?.messages.find(item => item.id === messageId && item.role === 'assistant');
    if (!source || typeof targetId !== 'string' || !/^shot:\d+$/.test(targetId) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 35000) return c.json({ ok: false, error: 'Sumber frame awal tidak valid.' }, 400);
    if (list(sessionId).some(job => job.status === 'running')) return c.json({ ok: false, error: 'Tunggu generasi proyek selesai sebelum mengganti frame awal.' }, 409);
    const image = await uploadedImage(form?.get('file'));
    if (!image) return c.json({ ok: false, error: 'Pilih frame PNG, JPEG, atau WebP berukuran maksimal 20 MB.' }, 400);
    const storyboard = list(sessionId).find(job => job.messageId === messageId && job.targetId === targetId && job.kind === 'image' && job.status === 'completed' && job.filename);
    if (storyboard?.filename && image.bytes.equals(Buffer.from(await Bun.file(join(directory, storyboard.filename)).arrayBuffer()))) return c.json({ ok: false, error: 'File ini sama dengan lembar storyboard. Upload satu frame adegan bersih tanpa panel atau tulisan.' }, 400);
    const id = crypto.randomUUID();
    const filename = `shot_${targetId.split(':')[1]}_keyframe_upload_${id}.${image.ext}`;
    const job: Job = { id, sessionId, messageId: messageId as string, targetId: `${targetId}:keyframe`, kind: 'image', status: 'completed', model: 'Uploaded clean keyframe', source: 'upload', aspectRatio: '9:16', prompt, mimeType: image.mimeType, filename, createdAt: new Date().toISOString() };
    await Bun.write(join(directory, filename), image.bytes);
    try { save(job); } catch (error) { await rm(join(directory, filename), { force: true }); throw error; }
    return c.json({ ok: true, job: publicJob(job) }, 201);
  });
  router.post('/:mediaId/confirm', async c => {
    const job = read(c.req.param('mediaId'));
    if (!job || job.sessionId !== c.req.param('id') || job.engine !== 'hanoman' || job.status !== 'running' || !job.awaitingConfirmation) return c.json({ ok: false, error: 'Tidak ada storyboard yang menunggu konfirmasi.' }, 409);
    try {
      await confirmHanomanGeneration(config?.hanoman, job.id);
      job.awaitingConfirmation = false;
      save(job);
      return c.json({ ok: true, job: publicJob(job) });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Konfirmasi gagal.' }, 502);
    }
  });
  router.post('/', async c => {
    const sessionId = c.req.param('id')!; const body = await c.req.json().catch(() => null);
    if (!body || !options.getSession(sessionId)!.messages.some(m => m.id === body.messageId && m.role === 'assistant')) return c.json({ ok: false, error: 'Sumber prompt tidak valid.' }, 400);
    if (typeof body.targetId !== 'string' || !/^[a-zA-Z0-9_:.-]{1,180}$/.test(body.targetId) || !['image', 'video'].includes(body.kind)) return c.json({ ok: false, error: 'Target generasi tidak valid.' }, 400);
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 35000) return c.json({ ok: false, error: 'Prompt wajib diisi, maksimal 35.000 karakter.' }, 400);
    const assetId = typeof body.assetId === 'string' && /^(?:CHAR|LOC|PROP)_[A-Z0-9_]+$/.test(body.assetId) ? body.assetId : undefined;
    if (body.aspectRatio !== undefined && !['9:16', '16:9', '1:1', '4:3', '3:4'].includes(body.aspectRatio)) return c.json({ ok: false, error: 'Rasio frame tidak didukung.' }, 400);
    if (body.kind === 'video' && body.resolution !== undefined && !['720p', '1080p'].includes(body.resolution)) return c.json({ ok: false, error: 'Pilih resolusi video 720p atau 1080p.' }, 400);
    if (body.kind === 'image' && body.imageSize !== undefined && !['1K', '2K', 'auto'].includes(body.imageSize)) return c.json({ ok: false, error: 'Resolusi gambar memakai HD (1K).' }, 400);
    // Normalize legacy Auto/2K requests too: all new image jobs use HD.
    const imageSize = body.kind === 'image' ? '1K' as const : undefined;
    const size = typeof body.size === 'string' && /^\d+x\d+$/.test(body.size) ? body.size : undefined;
    const aspectRatio = body.aspectRatio || '9:16';
    const resolution = body.kind === 'video' ? body.resolution || '720p' : undefined;
    const existing = list(sessionId);
    if (existing.some(j => j.messageId === body.messageId && j.targetId === body.targetId && j.kind === body.kind && j.status === 'running')) return c.json({ ok: false, error: 'Generasi ini masih berjalan.' }, 409);
    const session = options.getSession(sessionId)!;
    const sessionEngines = session.engines || defaultEngines;
    const engine = body.kind === 'video' ? (sessionEngines.video || 'gemini') : (sessionEngines.image || defaultEngines.image);
    let plannedSeconds: number | undefined;
    if (body.kind === 'video') {
      try {
        const source = session.messages.find(message => message.id === body.messageId)?.content || '';
        plannedSeconds = engine === 'minimax_h3' ? plannedMinimaxShotSeconds(prompt, source, body.targetId) : plannedShotSeconds(prompt, source, body.targetId) || body.seconds;
        if (plannedSeconds && engine !== 'minimax_h3') validateTimedDialogue(prompt, plannedSeconds);
      } catch (error) { return c.json({ ok: false, error: error instanceof Error ? error.message : 'Durasi shot tidak valid.' }, 400); }
    }
    if (body.kind === 'video' && engine === 'minimax_h3' && /^\s*OMNI(?:\s+FLASH)?\s*[—–:-]\s*(?:TEXT-TO-VIDEO|VIDEO\s+PROMPT)\b/im.test(prompt)) return c.json({ ok: false, error: 'Prompt ini masih untuk Omni Flash. Pilih output MiniMax H3 lalu minta Drado membuat ulang prompt video shot ini.' }, 400);
    if (engine === 'minimax_h3' && body.aspectRatio !== undefined && body.aspectRatio !== '9:16') return c.json({ ok: false, error: 'MiniMax H3 memerlukan frame vertikal 9:16.' }, 400);
    if (engine === 'minimax_h3' && body.seconds !== undefined && ![2, 4, 6, 8, 10].includes(body.seconds)) return c.json({ ok: false, error: 'Durasi MiniMax H3 harus 2, 4, 6, 8, atau 10 detik.' }, 400);
    if (body.kind === 'video' && engine === 'gemini' && body.seconds !== undefined && ![2, 4, 6, 8, 10].includes(body.seconds)) return c.json({ ok: false, error: 'Durasi Omni harus 2, 4, 6, 8, atau 10 detik.' }, 400);
    if (engine === 'minimax_h3' && body.seed !== undefined && (!Number.isSafeInteger(body.seed) || body.seed < 0)) return c.json({ ok: false, error: 'Seed MiniMax H3 harus bilangan bulat 0 atau lebih.' }, 400);
    if (engine === 'minimax_h3' && body.h3Crf !== undefined && ![18, 20, 23].includes(body.h3Crf)) return c.json({ ok: false, error: 'Kualitas MP4 MiniMax tidak valid.' }, 400);
    if (engine !== 'minimax_h3' && body.h3Crf !== undefined) return c.json({ ok: false, error: 'Kualitas MP4 ini hanya untuk MiniMax H3.' }, 400);
    if (body.manualFlowMasters !== undefined && typeof body.manualFlowMasters !== 'boolean') return c.json({ ok: false, error: 'Pilihan master Flow tidak valid.' }, 400);
    const manualFlowMasters = body.manualFlowMasters === true;
    if (manualFlowMasters && (engine !== 'hanoman' || !/^shot:\d+$/.test(body.targetId))) return c.json({ ok: false, error: 'Pilihan master Flow hanya berlaku untuk shot dengan engine Hanoman.' }, 400);

    const activeHanomanJobs = list().filter(j => j.engine === 'hanoman' && j.status === 'running');
    const activeApiJobs = [...active.keys()].filter(id => {
      const j = read(id);
      return j && j.engine !== 'hanoman';
    });
    if (engine === 'hanoman') {
      if (activeHanomanJobs.length >= 50) return c.json({ ok: false, error: 'Antrean Hanoman penuh (maksimal 50 generasi). Tunggu beberapa proses selesai.' }, 429);
    } else {
      if (activeApiJobs.length >= 2) return c.json({ ok: false, error: 'Dua generasi sedang berjalan. Tunggu proses selesai.' }, 429);
    }
    const storyboardAnchor = existing.find(j => j.messageId === body.messageId && j.targetId === body.targetId && j.kind === 'image' && j.status === 'completed' && (session.workflow === 'storyboard' ? /\bSTORYBOARD_ID:\s*STORYBOARD_EP\d+_C\d+_01\b/i.test(j.prompt) : body.aspectRatio === undefined || j.aspectRatio === aspectRatio));
    const anchor = engine === 'minimax_h3' ? existing.find(j => j.messageId === body.messageId && j.targetId === `${body.targetId}:keyframe` && j.kind === 'image' && j.status === 'completed' && j.filename && j.aspectRatio === '9:16') : storyboardAnchor;
    if (body.kind === 'video' && engine !== 'minimax_h3' && !anchor) return c.json({ ok: false, error: session.workflow === 'storyboard' ? 'Generate lembar storyboard lima panel untuk shot ini terlebih dahulu sebagai referensi video.' : `Generate gambar shot dengan rasio ${aspectRatio} terlebih dahulu sebagai start frame video.` }, 400);
    const storyboardImage = body.kind === 'image' && session.workflow === 'storyboard' && /^shot:\d+$/.test(body.targetId);
    const taggedIds = assetIds(prompt).filter(id => prompt.includes(`@${id}`));
    const shotImageTarget = body.kind === 'image' && /^shot:\d+(?::keyframe)?$/.test(body.targetId);
    const mentionedAssets = shotImageTarget ? assetIds(prompt) : [];
    const newMaster = body.kind === 'image' && assetId && (/(?:^|:)(?:master|0)$/i.test(body.targetId) || body.targetId === assetId);
    const required = body.kind === 'image' ? [...new Set([...taggedIds, ...mentionedAssets])].filter(id => !newMaster || id !== assetId) : [];
    const findReference = (assetId: string) => {
      const candidates = existing.filter(job => job.assetId === assetId && job.kind === 'image' && job.status === 'completed');
      const master = candidates.find(job => /(?:^|:)(?:master|0)$/i.test(job.targetId) || job.targetId === assetId);
      return master || (shotImageTarget ? undefined : candidates.at(-1));
    };
    const references = required.map(findReference);
    const missing = required.filter((_, index) => !references[index]);
    if (missing.length && !manualFlowMasters) return c.json({ ok: false, error: `Generate master asset berikut terlebih dahulu: ${missing.join(', ')}.` }, 400);
    const videoIds = body.kind === 'video' ? engine === 'minimax_h3' ? minimaxShotMasterIds(prompt) : assetIds(`${storyboardAnchor?.prompt || ''}\n${anchor?.prompt || ''}\n${prompt}`) : [];
    const missingVideoMasters = (engine === 'minimax_h3' ? minimaxVisibleCharacterIds(prompt) : videoIds).filter(assetId => !existing.some(job => job.assetId === assetId && job.kind === 'image' && job.status === 'completed' && job.filename && (/(?:^|:)(?:master|0)$/i.test(job.targetId) || job.targetId === assetId)));
    if (missingVideoMasters.length && (engine === 'minimax_h3' || !manualFlowMasters)) return c.json({ ok: false, error: `Master reference video belum tersedia: ${missingVideoMasters.join(', ')}. ${engine === 'minimax_h3' ? 'Buat atau upload gambar master tersebut terlebih dahulu.' : 'Generate master dan gambar shot terlebih dahulu.'}` }, 400);
    if (body.kind === 'video' && engine === 'minimax_h3' && !minimaxVisibleCharacterIds(prompt).length) return c.json({ ok: false, error: 'Prompt MiniMax perlu CAST CHAR_* dan minimal satu master karakter yang sudah diunggah.' }, 400);
    if (engine === 'minimax_h3' && minimaxVisibleCharacterIds(prompt).length > (anchor ? 8 : 9)) return c.json({ ok: false, error: `MiniMax H3 menerima maksimal ${anchor ? 8 : 9} master karakter${anchor ? ' bersama clean first frame' : ''}.` }, 400);
    if (body.kind === 'video' && engine === 'minimax_h3') {
      try { compileMinimaxFirstFramePrompt(renderPromptWithoutCameraGear(prompt, false), plannedSeconds ?? 10, minimaxVisibleCharacterIds(prompt), Boolean(anchor)); }
      catch (error) { return c.json({ ok: false, error: error instanceof Error ? error.message : 'Prompt MiniMax tidak valid.' }, 400); }
    }
    const omnirouteBaseUrl = typeof config?.omniroute?.baseUrl === 'function' ? config.omniroute.baseUrl() : config?.omniroute?.baseUrl;
    if (engine === 'hermes' ? !await hermesImageAvailable(config?.hermesImage) : engine === 'omniroute' ? !omnirouteBaseUrl : engine === 'hanoman' ? !await isHanomanAvailable(config?.hanoman) : engine === 'minimax_h3' ? !await minimaxH3Available(config?.minimaxH3) : !config?.apiKey) return c.json({ ok: false, error: engine === 'minimax_h3' ? 'MiniMax H3 belum siap. Periksa MINIMAX_H3_URL, USERNAME, PASSWORD, CA_CERT, dan curl di server backend.' : engine === 'hermes' ? 'Plugin image ChatGPT atau Python Hermes belum tersedia di backend.' : engine === 'omniroute' ? 'Omniroute image endpoint belum tersedia di backend.' : engine === 'hanoman' ? 'Project Hanoman belum ditemukan di kerjaan/python/gflowautomation. Pastikan folder dan file app.py tersedia.' : 'Gemini API key belum tersedia di backend. Gunakan GOOGLE_API_KEY atau GEMINI_API_KEY.' }, 503);
    // Readiness may await disk access; recheck before accepting a paid generation.
    if (!options.getSession(sessionId)) return c.json({ ok: false, error: 'Proyek tidak ditemukan.' }, 404);
    if (!options.getSession(sessionId)!.messages.some(message => message.id === body.messageId && message.role === 'assistant')) return c.json({ ok: false, error: 'Pesan sumber sudah dihapus. Pilih prompt lain sebelum generate.' }, 409);
    if (engine !== (body.kind === 'video' ? (options.getSession(sessionId)!.engines?.video || 'gemini') : options.getSession(sessionId)!.engines?.image || defaultEngines.image)) return c.json({ ok: false, error: 'Engine berubah. Generate ulang dengan pilihan terbaru.' }, 409);
    if ((engine !== 'hanoman' && activeApiJobs.length >= 2) || list(sessionId).some(j => j.messageId === body.messageId && j.targetId === body.targetId && j.kind === body.kind && j.status === 'running')) return c.json({ ok: false, error: 'Generasi lain sedang berjalan. Tunggu proses selesai.' }, 409);
    if (body.kind === 'video' && engine !== 'minimax_h3' && session.workflow !== 'storyboard' && anchor!.aspectRatio !== aspectRatio) return c.json({ ok: false, error: `Rasio video ${aspectRatio} harus sama dengan keyframe ${anchor!.aspectRatio}. Generate keyframe ${aspectRatio} atau pilih rasio yang sesuai.` }, 400);
    // For face/outfit anchors, include the already generated master identity if available.
    const identity = assetId && !/(?:^|:)(?:master|0)$/i.test(body.targetId) ? findReference(assetId) : undefined;
    const shotIndex = /^shot:(\d+):keyframe$/.exec(body.targetId);
    const priorEnd = shotIndex && !/\bCONTINUITY BREAK\b/i.test(prompt) ? Number(shotIndex[1]) > 1 ? existing.find(j => j.targetId === `shot:${Number(shotIndex[1]) - 1}:endframe` && j.kind === 'image' && j.status === 'completed' && j.filename) : /\bEP0*(?:[2-9]|\d{2,})_C\d+/i.test(prompt) ? existing.find(j => /:endframe$/.test(j.targetId) && j.kind === 'image' && j.status === 'completed' && j.filename) : undefined : undefined;
    if (shotIndex && Number(shotIndex[1]) > 1 && !/\bCONTINUITY BREAK\b/i.test(prompt) && !priorEnd && existing.some(j => j.targetId === `shot:${Number(shotIndex[1]) - 1}` && j.kind === 'video' && j.engine === 'minimax_h3' && j.status === 'completed')) return c.json({ ok: false, error: 'Frame akhir video sebelumnya belum siap. Tunggu JPEG kontinuitas dari server GPU atau upload frame awal shot ini sendiri.' }, 409);
    const previous = body.kind === 'image' && ['gemini', 'hermes', 'hanoman'].includes(engine) ? priorEnd || previousStoryboardImage(existing, { messageId: body.messageId, targetId: body.targetId, aspectRatio, prompt }) : undefined;
    const flowReferences = manualFlowMasters && body.kind === 'image' ? required.filter(id => id.startsWith('CHAR_') && !hanomanReferenceName(findReference(id))) : undefined;
    const usableReferences = manualFlowMasters ? references.filter((job): job is Job => Boolean(job && hanomanReferenceName(job))) : references.filter((job): job is Job => Boolean(job));
    const usableIdentity = manualFlowMasters && identity && !hanomanReferenceName(identity) ? undefined : identity;
    const ids = [...new Set([...usableReferences.map(j => j.id), ...(usableIdentity ? [usableIdentity.id] : []), ...(previous && (engine !== 'hermes' || references.length + Number(Boolean(identity)) < 16) ? [previous.id] : [])])];
    if (ids.some(id => !read(id))) return c.json({ ok: false, error: 'Master referensi sudah dihapus. Generate master terlebih dahulu.' }, 409);
    if (engine === 'hanoman' && ids.some(id => !hanomanReferenceName(read(id)!))) return c.json({ ok: false, error: 'Referensi gambar belum tersedia di Google Flow. Generate master dan storyboard yang diperlukan dengan Hanoman terlebih dahulu.' }, 400);
    if (engine === 'hanoman' && body.kind === 'video' && !hanomanReferenceName(anchor!)) return c.json({ ok: false, error: 'Gambar shot belum tersedia di Google Flow. Generate gambar shot dengan Hanoman terlebih dahulu.' }, 400);
    if (engine === 'omniroute' && ids.length) return c.json({ ok: false, error: 'Omniroute image generation belum mendukung lampiran gambar master/reference. Pilih Gemini atau Hermes untuk shot/anchor yang memakai master agar identitas visual benar-benar terikat.' }, 400);
    if (engine === 'hermes' && ids.length > 16) return c.json({ ok: false, error: 'Image ChatGPT via Hermes mendukung maksimal 16 referensi.' }, 400);
    const omnirouteModel = typeof config?.omniroute?.model === 'function' ? config.omniroute.model() : config?.omniroute?.model;
    const model = engine === 'hermes' ? config!.hermesImage!.model : engine === 'omniroute' ? (omnirouteModel || 'antigravity/gemini-3.1-flash-image') : engine === 'hanoman' ? (body.kind === 'video' ? 'Veo 2' : 'Nano Banana 2.1') : engine === 'minimax_h3' ? MINIMAX_H3_MODEL : body.kind === 'image' ? config!.imageModel : config!.videoModel;
    const cost = calculateCost(body.kind, engine === 'gemini' ? pricingFor(model, body.kind, config!.baseUrl) : undefined, undefined, false, true);
    const job: Job = { id: crypto.randomUUID(), sessionId, messageId: body.messageId, targetId: body.targetId, assetId, kind: body.kind, status: 'running', model, engine, aspectRatio: body.kind === 'video' && session.workflow !== 'storyboard' ? anchor?.aspectRatio || aspectRatio : aspectRatio, resolution, ...(engine === 'minimax_h3' ? { seconds: plannedSeconds ?? 10, h3Crf: body.h3Crf ?? 18, ...(body.seed === undefined ? {} : { seed: body.seed }) } : body.kind === 'video' && plannedSeconds ? { seconds: plannedSeconds } : {}), imageSize, size, prompt, ...(flowReferences?.length ? { flowReferences } : {}), createdAt: new Date().toISOString(), cost };
    save(job);
    if (engine === 'hanoman') {
      enqueueHanoman(job, ids, anchor?.id);
    } else {
      void generate(job, ids, anchor?.id);
    }
    return c.json({ ok: true, job: publicJob(job) }, 202);
  });
  router.post('/:mediaId/recover', async c => {
    const job = read(c.req.param('mediaId'));
    if (!job || job.sessionId !== c.req.param('id') || job.kind !== 'video' || job.engine !== 'minimax_h3' || !job.providerReference) return c.json({ ok: false, error: 'ID video MiniMax di server tidak ditemukan.' }, 404);
    if (job.status === 'completed') {
      if (job.driveStatus === 'completed') return c.json({ ok: false, error: 'Video sudah tersimpan di Google Drive.' }, 409);
      if (job.driveStatus && job.driveStatus !== 'failed') return c.json({ ok: false, error: 'Unggah ke Google Drive masih berjalan.' }, 409);
      job.driveStatus = 'pending'; delete job.driveError; save(job); enqueueDrive(job);
      return c.json({ ok: true, job: publicJob(job) }, 202);
    }
    if (/HTTP (?:400|404|422)|timeline guides require base H3/i.test(job.error || '')) return c.json({ ok: false, error: 'Job ini ditolak server MiniMax dan tidak dapat diunduh. Setelah backend di-restart, buat job video baru dengan frame awal yang sama.' }, 409);
    if (active.has(job.id) || job.status === 'running') return c.json({ ok: false, error: 'Pemantauan MiniMax masih berjalan.' }, 409);
    if (active.size >= 2) return c.json({ ok: false, error: 'Dua proses media sedang berjalan. Tunggu salah satunya selesai.' }, 429);
    if (!await minimaxH3Available(config?.minimaxH3)) return c.json({ ok: false, error: 'Konfigurasi MiniMax H3 belum siap.' }, 503);
    job.status = 'running';
    delete job.error;
    save(job);
    void generate(job, [], undefined);
    return c.json({ ok: true, job: publicJob(job) }, 202);
  });
  router.get('/:mediaId/server-content', async c => {
    const job = read(c.req.param('mediaId'));
    if (!job || job.sessionId !== c.req.param('id') || job.kind !== 'video' || job.engine !== 'minimax_h3' || !job.providerReference) return c.json({ ok: false, error: 'Video MiniMax tidak ditemukan.' }, 404);
    if (job.providerStatus !== 'completed') return c.json({ ok: false, error: 'File video belum selesai di server MiniMax.' }, 409);
    try {
      const stream = await streamMinimaxH3Video(config?.minimaxH3, job.providerReference, c.req.raw.signal);
      const shot = /^shot:(\d+)$/.exec(job.targetId)?.[1] || 'video';
      return new Response(stream, { headers: { 'Content-Type': 'video/mp4', 'Content-Disposition': `attachment; filename="shot_${shot}_minimax_server.mp4"`, 'Cache-Control': 'no-store' } });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Video MiniMax gagal diambil dari server.' }, 502);
    }
  });
  router.get('/:mediaId/content', async c => {
    const job = read(c.req.param('mediaId'));
    if (!job || job.sessionId !== c.req.param('id') || job.status !== 'completed' || !job.filename) return c.json({ ok: false, error: 'File hasil tidak ditemukan.' }, 404);
    const file = Bun.file(join(directory, job.filename)); if (!await file.exists()) return c.json({ ok: false, error: 'File hasil tidak ada di backend.' }, 404);
    const headers: Record<string, string> = { 'Content-Type': job.mimeType!, 'Accept-Ranges': 'bytes' };
    if (c.req.query('download') === '1') {
      const ext = job.filename.split('.').pop() || 'jpg';
      let downloadName = job.filename;
      if (job.assetId) {
        const variant = job.targetId?.includes(':') ? job.targetId.split(':').pop() : '';
        downloadName = (!variant || variant === 'master' ? job.assetId : `${job.assetId}_${variant}`) + `.${ext}`;
      } else if (job.targetId?.startsWith('shot:')) {
        const parts = job.targetId.split(':');
        downloadName = `${job.kind === 'image' ? storyboardId(job.prompt) || `shot_${parts[1] || '1'}_image` : `shot_${parts[1] || '1'}_video`}.${ext}`;
      }
      headers['Content-Disposition'] = `attachment; filename="${downloadName}"`;
    }
    const range = c.req.header('range')?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]); const end = Math.min(range[2] ? Number(range[2]) : file.size - 1, file.size - 1);
      if (start > end || start >= file.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${file.size}` } });
      return new Response(file.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${file.size}`, 'Content-Length': String(end - start + 1) } });
    }
    return new Response(file, { headers });
  });
  const usage = () => {
    const jobs = (db.query('SELECT data FROM media_costs').all() as { data: string }[]).map(row => JSON.parse(row.data) as LedgerJob).filter(job => job.source !== 'upload' && job.engine !== 'hermes' && job.engine !== 'omniroute' && job.engine !== 'hanoman' && job.engine !== 'minimax_h3');
    const counts = (kind: Job['kind']) => {
      const matches = jobs.filter(job => job.kind === kind);
      return { total: matches.length, completed: matches.filter(job => job.status === 'completed').length, failed: matches.filter(job => job.status === 'failed').length, running: matches.filter(job => job.status === 'running').length, cost: costTotals(matches) };
    };
    return { image: counts('image'), video: counts('video'), cost: costTotals(jobs), jobs: jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50).map(job => ({ ...job, url: options.getSession(job.sessionId) && read(job.id)?.status === 'completed' ? job.url : undefined })) };
  };
  return { router, usage, busy: (id: string) => list(id).some(j => j.status === 'running' || j.engine === 'minimax_h3' && ['pending', 'preparing', 'uploading'].includes(j.driveStatus || '')), removeMessage: (sessionId: string, messageId: string) => { for (const job of list(sessionId)) if (job.messageId === messageId) db.query('DELETE FROM media WHERE id = ?').run(job.id); }, removeSession: (id: string) => db.query('DELETE FROM media WHERE session_id = ?').run(id), close: () => { if (closed) return; closed = true; hanomanQueue.length = 0; for (const controller of active.values()) controller.abort(); db.close(); } };
}
