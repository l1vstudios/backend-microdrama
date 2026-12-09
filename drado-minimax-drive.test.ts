import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startH3DriveCopy } from './drado-minimax-drive';

test('Vast sync targets one video subfolder and resolves the current Drive connection', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'h3-drive-test-'));
  const key = join(directory, 'key');
  writeFileSync(key, 'fixture-key');
  const originalFetch = globalThis.fetch;
  const calls: { url: string; body?: any }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(url.endsWith('/cloud_integrations/')
      ? [{ id: 47990, name: 'ttt', cloud_type: 'drive' }]
      : { success: true, copy_id: 116519, result_url: 'https://s3.amazonaws.com/public.vast.ai/instance_logs/test.log' });
  }) as typeof fetch;
  try {
    const id = 'video_gen_0123456789abcdef0123456789abcdef';
    const result = await startH3DriveCopy({ apiKeyPath: key, instanceId: '64008794', connectionName: 'ttt', folderPath: '/MiniMax-H3-Test', folderUrl: '', sshHost: '', sshPort: 19166, sshKeyPath: '' }, id);
    expect(result.copyId).toBe(116519);
    expect(calls[1]?.body).toMatchObject({
      src: `/workspace/h3/proxy/drive-ready/${id}`,
      dst: `/MiniMax-H3-Test/${id}`,
      selected: '47990',
      transfer: 'Instance To Cloud',
    });
  } finally {
    globalThis.fetch = originalFetch;
    rmSync(directory, { recursive: true, force: true });
  }
});
