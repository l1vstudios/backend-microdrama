import { Database } from 'bun:sqlite';
import { join } from 'node:path';

export type OmnirouteStoredConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  imageModel: string;
  source: 'db' | 'env';
  updatedAt?: string;
};

export type DradoSettings = {
  getSetting: (key: string) => string | null;
  setSetting: (key: string, value: string) => void;
  deleteSetting: (key: string) => void;
  getOmnirouteConfig: () => OmnirouteStoredConfig;
  setOmnirouteConfig: (config: { baseUrl?: string; apiKey?: string; model?: string; imageModel?: string }) => OmnirouteStoredConfig;
  resetOmnirouteConfig: () => OmnirouteStoredConfig;
  close: () => void;
};

export function createDradoSettings(
  directory: string,
  defaults: { baseUrl: string; apiKey: string; model: string; imageModel?: string }
): DradoSettings {
  const db = new Database(join(directory, 'settings.sqlite'), { create: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  const getStmt = db.query('SELECT value FROM settings WHERE key = ?');
  const setStmt = db.query('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  const delStmt = db.query('DELETE FROM settings WHERE key = ?');

  const getSetting = (key: string): string | null => {
    const row = getStmt.get(key) as { value: string } | null;
    return row ? row.value : null;
  };

  const setSetting = (key: string, value: string) => {
    setStmt.run(key, value, new Date().toISOString());
  };

  const deleteSetting = (key: string) => {
    delStmt.run(key);
  };

  const defaultImageModel = defaults.imageModel || 'antigravity/gemini-3.1-flash-image';

  const getOmnirouteConfig = (): OmnirouteStoredConfig => {
    const dbUrl = getSetting('omniroute_base_url');
    const dbKey = getSetting('omniroute_api_key');
    const dbModel = getSetting('omniroute_model');
    const dbImageModel = getSetting('omniroute_image_model');
    const updatedAtRow = db.query(
      "SELECT MAX(updated_at) as updated_at FROM settings WHERE key IN ('omniroute_base_url', 'omniroute_api_key', 'omniroute_model', 'omniroute_image_model')"
    ).get() as { updated_at: string | null } | null;

    const hasDb = dbUrl !== null || dbKey !== null || dbModel !== null || dbImageModel !== null;

    return {
      baseUrl: dbUrl !== null ? dbUrl : defaults.baseUrl,
      apiKey: dbKey !== null ? dbKey : defaults.apiKey,
      model: dbModel !== null ? dbModel : defaults.model,
      imageModel: dbImageModel !== null ? dbImageModel : defaultImageModel,
      source: hasDb ? 'db' : 'env',
      ...(updatedAtRow?.updated_at ? { updatedAt: updatedAtRow.updated_at } : {}),
    };
  };

  const setOmnirouteConfig = (config: { baseUrl?: string; apiKey?: string; model?: string; imageModel?: string }): OmnirouteStoredConfig => {
    if (config.baseUrl !== undefined) {
      setSetting('omniroute_base_url', config.baseUrl.trim());
    }
    if (config.apiKey !== undefined) {
      setSetting('omniroute_api_key', config.apiKey.trim());
    }
    if (config.model !== undefined) {
      setSetting('omniroute_model', config.model.trim() || defaults.model);
    }
    if (config.imageModel !== undefined) {
      setSetting('omniroute_image_model', config.imageModel.trim() || defaultImageModel);
    }
    return getOmnirouteConfig();
  };

  const resetOmnirouteConfig = (): OmnirouteStoredConfig => {
    deleteSetting('omniroute_base_url');
    deleteSetting('omniroute_api_key');
    deleteSetting('omniroute_model');
    deleteSetting('omniroute_image_model');
    return getOmnirouteConfig();
  };

  return {
    getSetting,
    setSetting,
    deleteSetting,
    getOmnirouteConfig,
    setOmnirouteConfig,
    resetOmnirouteConfig,
    close: () => db.close(),
  };
}
