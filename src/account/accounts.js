import { accountRequest, createCloudMedia, useCloudWorkspace } from './cloud-workspace.js';
import { loadDeviceWorkspace, saveDeviceWorkspace } from './workspace-session.js';
import { LIVE_OPTIONS } from './live-sync.js';
import BackupPassword from './BackupPassword.jsx';
import StoredSecret from './StoredSecret.jsx';

export const accounts = {
  request: accountRequest,
  createMedia: createCloudMedia,
  useWorkspace: useCloudWorkspace,
  loadWorkspace: loadDeviceWorkspace,
  saveWorkspace: saveDeviceWorkspace,
  liveOptions: LIVE_OPTIONS,
  BackupPassword,
  StoredSecret,
};
