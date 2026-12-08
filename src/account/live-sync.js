export const LIVE_OPTIONS = [
  { id: 'model', label: 'Sync model changes', detail: 'Follow the selected model across devices.' },
  { id: 'chats', label: 'Sync chats', detail: 'See new, updated, and deleted chats as they happen.' },
  { id: 'generation', label: 'Sync generation status', detail: 'Share thinking, search, and generation progress.' },
  { id: 'session', label: 'Sync exact session state', detail: 'Share the open chat, composer draft, and web-search toggle.' },
  { id: 'settings', label: 'Sync settings and colors', detail: 'Apply provider, preference, and color changes live.' },
];

export const LIVE_TOPICS = LIVE_OPTIONS.map(({ id }) => id);

export function livePreferences(value) {
  return Object.fromEntries(LIVE_TOPICS.map((id) => [
    id, typeof value?.[id] === 'boolean' ? value[id] : id !== 'session',
  ]));
}

export function sessionState({ currentChatId, draft, webEnabled }) {
  return {
    currentChatId: typeof currentChatId === 'string' ? currentChatId.slice(0, 200) : null,
    draft: typeof draft === 'string' ? draft.slice(0, 100000) : '',
    webEnabled: typeof webEnabled === 'boolean' ? webEnabled : null,
  };
}

export function modelState(selection) {
  return typeof selection?.providerId === 'string' && typeof selection?.modelId === 'string'
    ? { providerId: selection.providerId.slice(0, 400), modelId: selection.modelId.slice(0, 400) }
    : null;
}
