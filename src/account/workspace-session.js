export function sharedWorkspace({ chats, settings }) {
  return { chats, settings };
}

export function withDeviceWorkspace(workspace, device = {}) {
  const { currentChatId, draft, selectedModel, webEnabled } = device;
  return {
    ...workspace,
    currentChatId: workspace.chats.some(({ id }) => id === currentChatId) ? currentChatId : null,
    draft: typeof draft === 'string' ? draft.slice(0, 500000) : '',
    selectedModel:
      typeof selectedModel?.providerId === 'string' && typeof selectedModel?.modelId === 'string'
        ? { providerId: selectedModel.providerId, modelId: selectedModel.modelId }
        : null,
    webEnabled: typeof webEnabled === 'boolean' ? webEnabled : null,
  };
}

const deviceKey = (username) => `hydroxide.device.v1:${username}`;

export function loadDeviceWorkspace(account, useLegacyState) {
  let device = useLegacyState ? account.workspace : {};
  try {
    const stored = JSON.parse(localStorage.getItem(deviceKey(account.username)));
    if (stored && typeof stored === 'object') device = stored;
  } catch {
    // The cloud workspace remains available if browser storage is unavailable.
  }
  return withDeviceWorkspace(sharedWorkspace(account.workspace), device);
}

export function saveDeviceWorkspace(username, { currentChatId, draft, selectedModel, webEnabled }) {
  localStorage.setItem(
    deviceKey(username),
    JSON.stringify({ currentChatId, draft, selectedModel, webEnabled }),
  );
}
