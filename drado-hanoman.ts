import { join } from 'node:path';

export type HanomanConfig = {
  url?: string;
  dir?: string;
  python?: string;
};

const DEFAULT_HANOMAN_URL = 'http://127.0.0.1:8000';
const DEFAULT_HANOMAN_DIR = '/Users/brainsoft/kerjaan/python/gflowautomation';
const DEFAULT_HANOMAN_PYTHON = 'python3';

let serverSpawnPromise: Promise<string> | null = null;

function resolveConfig(config?: HanomanConfig): Required<HanomanConfig> {
  const url = (config?.url || process.env.HANOMAN_URL || DEFAULT_HANOMAN_URL).replace(/\/+$/, '');
  const dir = config?.dir || process.env.HANOMAN_PATH || DEFAULT_HANOMAN_DIR;
  const python = config?.python || process.env.HANOMAN_PYTHON || DEFAULT_HANOMAN_PYTHON;
  return { url, dir, python };
}

export async function isHanomanAvailable(config?: HanomanConfig): Promise<boolean> {
  const { url, dir } = resolveConfig(config);
  try {
    const res = await fetch(`${url}/api/status`, {
      signal: AbortSignal.timeout(1200),
    });
    if (res.ok) return true;
  } catch {
    /* server not responding */
  }
  const appPy = Bun.file(join(dir, 'app.py'));
  return await appPy.exists();
}

export async function ensureHanomanServer(config?: HanomanConfig): Promise<string> {
  const { url, dir, python } = resolveConfig(config);
  try {
    const check = await fetch(`${url}/api/status`, {
      signal: AbortSignal.timeout(1200),
    });
    if (check.ok) return url;
  } catch {
    /* server not running yet */
  }

  if (serverSpawnPromise) return serverSpawnPromise;

  serverSpawnPromise = (async () => {
    const appPy = Bun.file(join(dir, 'app.py'));
    if (!await appPy.exists()) {
      throw new Error(`Project Hanoman tidak ditemukan di ${dir}. Pastikan folder gflowautomation tersedia.`);
    }

    try {
      const proc = Bun.spawn([python, 'app.py'], {
        cwd: dir,
        stdout: 'ignore',
        stderr: 'inherit',
      });
      proc.unref();
    } catch (cause) {
      throw new Error(`Gagal menjalankan Hanoman (${python} app.py): ${cause instanceof Error ? cause.message : String(cause)}`);
    }

    const start = Date.now();
    while (Date.now() - start < 20000) {
      await new Promise(r => setTimeout(r, 600));
      try {
        const ping = await fetch(`${url}/api/status`, {
          signal: AbortSignal.timeout(1000),
        });
        if (ping.ok) return url;
      } catch {
        /* continue waiting */
      }
    }
    throw new Error(`Server Hanoman di ${url} tidak merespons setelah 20 detik. Jalankan 'python3 app.py' di ${dir} secara manual.`);
  })().finally(() => {
    serverSpawnPromise = null;
  });

  return serverSpawnPromise;
}

export async function generateHanomanImage(
  config: HanomanConfig | undefined,
  input: {
    prompt: string;
    aspectRatio: string;
    filename?: string;
    references?: string[];
    model?: string;
    timeoutSeconds?: number;
    confirmationId?: string;
    onAwaitingConfirmation?: () => void;
  },
  signal?: AbortSignal
): Promise<{ data: string; mimeType: string; warning?: string }> {
  const { dir } = resolveConfig(config);
  const serverUrl = await ensureHanomanServer(config);
  const timeoutMs = (input.timeoutSeconds || 240) * 1000 + (input.confirmationId ? 3600000 : 0);
  const combinedSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs + 10000)])
    : AbortSignal.timeout(timeoutMs + 10000);

  let notified = false;
  const statusTimer = input.confirmationId ? setInterval(() => {
    void fetch(`${serverUrl}/api/status`, { signal: AbortSignal.timeout(1500) })
      .then(response => response.json() as Promise<{ status?: string; confirmation_id?: string }>)
      .then(status => {
        if (!notified && status.status === 'awaiting_confirmation' && status.confirmation_id === input.confirmationId) {
          notified = true;
          input.onAwaitingConfirmation?.();
        }
      }).catch(() => {});
  }, 1000) : undefined;
  let response: Response;
  try {
    response = await fetch(`${serverUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: combinedSignal,
    body: JSON.stringify({
      prompt: input.prompt,
      model: input.model || 'Nano Banana 2.1',
      aspect: input.aspectRatio,
      count: 1,
      filename: input.filename,
      references: input.references && input.references.length > 0 ? input.references : undefined,
      timeout: input.timeoutSeconds || 240,
      confirmation_id: input.confirmationId,
    }),
    });
  } finally {
    if (statusTimer) clearInterval(statusTimer);
  }

  const json: any = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new Error(json?.error || `Hanoman image generate gagal (HTTP ${response.status}).`);
  }

  const filename = json.files?.[0];
  if (!filename) {
    throw new Error('Hanoman tidak mengembalikan file hasil gambar.');
  }

  const localFile = Bun.file(join(dir, 'outputs', filename));
  let fileBuffer: ArrayBuffer;
  if (await localFile.exists()) {
    fileBuffer = await localFile.arrayBuffer();
  } else {
    const fileRes = await fetch(`${serverUrl}/outputs/${encodeURIComponent(filename)}`, {
      signal: combinedSignal,
    });
    if (!fileRes.ok) {
      throw new Error(`Gagal mengunduh hasil gambar Hanoman: ${filename}`);
    }
    fileBuffer = await fileRes.arrayBuffer();
  }

  const mimeType = filename.endsWith('.jpg') || filename.endsWith('.jpeg')
    ? 'image/jpeg'
    : filename.endsWith('.webp')
    ? 'image/webp'
    : 'image/png';

  const base64 = Buffer.from(fileBuffer).toString('base64');
  const warning = Array.isArray(json.warnings) ? json.warnings.filter((item: unknown) => typeof item === 'string').join(' ') : '';
  return { data: base64, mimeType, ...(warning ? { warning } : {}) };
}

export async function confirmHanomanGeneration(config: HanomanConfig | undefined, confirmationId: string): Promise<void> {
  const { url } = resolveConfig(config);
  const response = await fetch(`${url}/api/confirm_generation`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmation_id: confirmationId }),
    signal: AbortSignal.timeout(10000),
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.detail || data.error || 'Konfirmasi Hanoman gagal.');
}

export async function generateHanomanVideo(
  config: HanomanConfig | undefined,
  input: {
    prompt: string;
    aspectRatio: string;
    resolution?: string;
    filename?: string;
    references?: string[];
    model?: string;
    durationSeconds?: number;
    timeoutSeconds?: number;
  },
  signal?: AbortSignal
): Promise<{ data: string; mimeType: string; warning?: string }> {
  const { dir } = resolveConfig(config);
  const serverUrl = await ensureHanomanServer(config);
  const timeoutMs = (input.timeoutSeconds || 300) * 1000;
  const combinedSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs + 10000)])
    : AbortSignal.timeout(timeoutMs + 10000);

  const response = await fetch(`${serverUrl}/api/generate_video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: combinedSignal,
    body: JSON.stringify({
      prompt: input.prompt,
      duration: input.durationSeconds || 5,
      resolution: input.resolution || '720p',
      aspect: input.aspectRatio,
      model: input.model || 'Veo 2',
      filename: input.filename,
      references: input.references && input.references.length > 0 ? input.references : undefined,
      timeout: input.timeoutSeconds || 300,
    }),
  });

  const json: any = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new Error(json?.error || `Hanoman video generate gagal (HTTP ${response.status}).`);
  }

  const filename = json.files?.[0];
  if (!filename) {
    throw new Error('Hanoman tidak mengembalikan file hasil video.');
  }

  const localFile = Bun.file(join(dir, 'outputs', filename));
  let fileBuffer: ArrayBuffer;
  if (await localFile.exists()) {
    fileBuffer = await localFile.arrayBuffer();
  } else {
    const fileRes = await fetch(`${serverUrl}/outputs/${encodeURIComponent(filename)}`, {
      signal: combinedSignal,
    });
    if (!fileRes.ok) {
      throw new Error(`Gagal mengunduh hasil video Hanoman: ${filename}`);
    }
    fileBuffer = await fileRes.arrayBuffer();
  }

  const base64 = Buffer.from(fileBuffer).toString('base64');
  const warning = Array.isArray(json.warnings) ? json.warnings.filter((item: unknown) => typeof item === 'string').join(' ') : '';
  return { data: base64, mimeType: 'video/mp4', ...(warning ? { warning } : {}) };
}
