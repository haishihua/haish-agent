import type { EnvironmentWorkspace } from './execution-environment.js';

export type LocalProject = {
  id: string;
  name: string;
  rootPath: string;
  environment?: EnvironmentWorkspace;
  createdAt: string;
};

export type DirectoryPickResult = { canceled: true } | { canceled: false; project: LocalProject };

export type SkillDirectoryPickResult = { canceled: true } | { canceled: false; path: string; name: string };

export type FileEntry = {
  name: string;
  relativePath: string;
  kind: 'file' | 'directory';
  size?: number;
  modifiedAt?: string;
};

export type ReadFileResult = {
  relativePath: string;
  content: string;
  encoding: 'utf8';
};

/** Result of handing an absolute path to the OS default application. */
export type OpenPathResult = { ok: true } | { ok: false; error: string };

export type LocalRuntimeStatus = 'idle' | 'starting' | 'ready' | 'failed' | 'stopped';

export type LocalRuntimeState = {
  status: LocalRuntimeStatus;
  baseUrl: string;
  pid?: number;
  message?: string;
};

export type RemotePairingState = {
  code: string;
  endpoint: string;
  pairing_uri: string;
  expires_in: number;
};

export type RemoteDevice = {
  device_id: string;
  name: string;
  created_at: number;
  last_seen_at: number;
};

export type RemoteAdapterStatus = 'idle' | 'starting' | 'ready' | 'failed' | 'stopped';

export type RemoteTunnelState = {
  enabled: boolean;
  running: boolean;
  pid: number | null;
  server: string | null;
  remote_port: number | null;
  restarts: number;
  last_error: string | null;
};

export type RemoteAdapterState = {
  status: RemoteAdapterStatus;
  origin: string;
  pid?: number;
  /** True when this instance is using an adapter another running instance
   *  started, so it must not stop or replace it. */
  adopted?: boolean;
  version?: string;
  runtimeOnline?: boolean;
  tunnel?: RemoteTunnelState;
  message?: string;
};

/** The frps endpoint this computer publishes itself through. */
export type RemoteSettings = {
  serverAddr: string;
  serverPort: number;
  remotePort: number;
  publicEndpoint: string;
  token: string;
};

export type WindowVisualState = {
  fullScreen: boolean;
  maximized: boolean;
};

export type AppUpdateStatus =
  'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'unsupported';

export type AppUpdateState = {
  status: AppUpdateStatus;
  currentVersion: string;
  availableVersion?: string;
  progressPercent?: number;
  message?: string;
  canInstall: boolean;
  isPackaged: boolean;
};

export type RealtimeTaskCommand = {
  request_id: string;
  operation: 'start' | 'rerun' | 'edit' | 'rerun_node';
  conversation_id?: string;
  task_id?: string;
  node_id?: string;
  payload: Record<string, unknown>;
};

export type HaishDesktopApi = {
  platform: NodeJS.Platform;
  apiBase: string;
  homePath: string;
  getRuntimeStatus: () => Promise<LocalRuntimeState>;
  startRemotePairing: () => Promise<RemotePairingState>;
  listRemoteDevices: () => Promise<RemoteDevice[]>;
  revokeRemoteDevice: (deviceId: string) => Promise<boolean>;
  getRemoteStatus: () => Promise<RemoteAdapterState>;
  getRemoteSettings: () => Promise<RemoteSettings | null>;
  saveRemoteSettings: (settings: RemoteSettings) => Promise<RemoteAdapterState>;
  /** Canonical conversation read cursors shared by desktop and paired remote clients. */
  getConversationReads: () => Promise<Record<string, number>>;
  markConversationRead: (conversationId: string, seenAtMs?: number) => Promise<number>;
  /** Start macOS's native Dock attention animation when Haish is not active. */
  notifyTaskComplete: () => Promise<boolean>;
  /** Display the absolute number of completed-but-unviewed tasks in the Dock. */
  setTaskCompletionBadgeCount: (count: number) => Promise<number>;
  getWindowState: () => Promise<WindowVisualState>;
  onWindowStateChange: (callback: (state: WindowVisualState) => void) => () => void;
  getAppUpdateState: () => Promise<AppUpdateState>;
  checkForAppUpdates: () => Promise<AppUpdateState>;
  downloadAppUpdate: () => Promise<AppUpdateState>;
  installAppUpdate: () => Promise<AppUpdateState>;
  /** One-shot: check → download → quitAndInstall when a newer version exists. */
  applyLatestAppUpdate: () => Promise<AppUpdateState>;
  onAppUpdateStateChange: (callback: (state: AppUpdateState) => void) => () => void;
  pickProjectDirectory: () => Promise<DirectoryPickResult>;
  pickSkillDirectory: () => Promise<SkillDirectoryPickResult>;
  listProjects: () => Promise<LocalProject[]>;
  listDirectory: (projectId: string, relativePath?: string) => Promise<FileEntry[]>;
  readFile: (projectId: string, relativePath: string) => Promise<ReadFileResult>;
  /** Open an absolute path with the OS default application (Finder double-click). */
  openLocalPath: (absolutePath: string) => Promise<OpenPathResult>;
  readToolScreenshot: (imagePath: string, taskId: string) => Promise<string>;
  copyImage: (dataUrl: string) => Promise<boolean>;
  getPathForFile: (file: File) => string;
  runTaskStream: (command: RealtimeTaskCommand, onEvent: (event: Record<string, unknown>) => void) => Promise<void>;
  onConversationEvent: (callback: (event: Record<string, unknown>) => void) => () => void;
  onScheduleEvent: (callback: (event: Record<string, unknown>) => void) => () => void;
  onSettingsEvent: (callback: (event: Record<string, unknown>) => void) => () => void;
  onApprovalEvent: (callback: (event: Record<string, unknown>) => void) => () => void;
  resolveApproval: (
    approvalKind: 'tool' | 'workflow' | 'user_input' | 'browser_runtime' | 'computer_runtime',
    approvalId: string,
    payload: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
};

declare global {
  interface Window {
    HAISH_API_BASE?: string;
    haish: HaishDesktopApi;
  }
}
