import { session } from 'electron';

// Match electron-updater's ElectronHttpExecutor partition and Chromium network
// stack. Resolve lazily: Electron sessions are available only after app readiness.
const UPDATE_SESSION_PARTITION = 'electron-updater';
export function linuxUpdaterFetch(url: string, init: RequestInit): Promise<Response> {
  return session.fromPartition(UPDATE_SESSION_PARTITION, { cache: false }).fetch(url, init);
}
