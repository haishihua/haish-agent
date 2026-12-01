import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RELEASE_URL = 'https://api.github.com/repos/haishihua/haish-agent/releases/latest';
const MAX_PACKAGE_SIZE = 1024 * 1024 * 1024;

type ReleaseAsset = { name?: string; browser_download_url?: string; digest?: string; size?: number };
type Release = { tag_name?: string; draft?: boolean; prerelease?: boolean; assets?: ReleaseAsset[] };
export type LinuxUpdate = { version: string; url: string; sha256: string; size: number };
// Inject Electron's updater session fetch; never silently fall back to Node fetch.
export type UpdateFetch = (url: string, init: RequestInit) => Promise<Response>;

// Debian releases use stable, numeric versions. Never offer a downgrade or a prerelease.
export function isNewerLinuxVersion(candidate: string, current: string): boolean {
  const parse = (value: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(value)?.slice(1).map(Number);
  const next = parse(candidate);
  const installed = parse(current);
  if (!next || !installed || [...next, ...installed].some((n) => !Number.isSafeInteger(n))) return false;
  for (let i = 0; i < 3; i += 1) {
    if (next[i] !== installed[i]) return next[i] > installed[i];
  }
  return false;
}

export function selectLinuxUpdate(release: Release, currentVersion: string): LinuxUpdate | null {
  if (release.draft || release.prerelease) throw new Error('Invalid release');
  const version = String(release.tag_name || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^\d+\.\d+\.\d+$/.test(currentVersion)) throw new Error('Invalid release version');
  if (!isNewerLinuxVersion(version, currentVersion)) return null;
  const asset = release.assets?.find((item) => item.name === `Haish-${version}-linux-x64.deb`);
  const digest = /^sha256:([a-f0-9]{64})$/i.exec(asset?.digest || '');
  const url = asset?.browser_download_url || '';
  const expectedUrl = `https://github.com/haishihua/haish-agent/releases/download/v${version}/Haish-${version}-linux-x64.deb`;
  if (!asset || !digest || url !== expectedUrl || !Number.isSafeInteger(asset.size) || !asset.size || asset.size > MAX_PACKAGE_SIZE || asset.size < 0) {
    throw new Error('Linux update package or checksum unavailable');
  }
  return { version, url, sha256: digest[1].toLowerCase(), size: asset.size };
}

export async function checkLinuxUpdate(currentVersion: string, updateFetch: UpdateFetch): Promise<LinuxUpdate | null> {
  const response = await updateFetch(RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Haish-Updater' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Update feed unavailable (${response.status})`);
  }
  return selectLinuxUpdate(await response.json() as Release, currentVersion);
}

export async function downloadLinuxUpdate(update: LinuxUpdate, onProgress: (percent: number) => void, updateFetch: UpdateFetch): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'haish-update-'));
  const file = path.join(dir, `Haish-${update.version}-linux-x64.deb`);
  try {
    const response = await updateFetch(update.url, { signal: AbortSignal.timeout(30 * 60_000) });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Update download failed (${response.status})`);
    }
    let output: fs.promises.FileHandle;
    try {
      output = await fs.promises.open(file, 'wx', 0o600);
    } catch (error) {
      await response.body.cancel().catch(() => undefined);
      throw error;
    }
    const hash = createHash('sha256');
    let received = 0;
    let lastProgressTime = 0;
    try {
      for await (const chunk of response.body) {
        received += chunk.length;
        if (received > update.size) throw new Error('Update package size mismatch');
        hash.update(chunk);
        await output.writeFile(chunk);
        const now = Date.now();
        if (now - lastProgressTime >= 250 && received < update.size) {
          lastProgressTime = now;
          onProgress(received / update.size * 100);
        }
      }
    } finally {
      await output.close();
    }
    if (received !== update.size || hash.digest('hex') !== update.sha256) throw new Error('Update package checksum mismatch');
    // apt's sandbox user must be able to read the verified package; the directory remains
    // owner-writable only, so another user cannot replace it before installation.
    await fs.promises.chmod(file, 0o644);
    await fs.promises.chmod(dir, 0o755);
    onProgress(100);
    return file;
  } catch (error) {
    await fs.promises.rm(dir, { recursive: true, force: true });
    throw error;
  }
}
