export const APPROVAL_MODES = [
  { id: 'ask', label: 'Ask me' },
  { id: 'auto', label: 'Approve for me' },
  { id: 'none', label: 'Don’t ask me' },
];

// Provider tool loops emit several assistant messages for one user prompt.
// Group only the presentation so saved history and provider context stay intact.
export function groupAgentMessages(messages) {
  const grouped = [];
  for (const message of messages) {
    const previous = grouped.at(-1);
    if (message.info.role === 'assistant' && previous?.info.role === 'assistant') {
      previous.parts.push(...message.parts);
      previous.info.interrupted ||= message.info.interrupted;
    } else {
      grouped.push({ ...message, info: { ...message.info }, parts: [...message.parts] });
    }
  }
  return grouped;
}

export function agentPreference(key, value) {
  const storageKey = 'hydroxide.agent.' + key;
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(storageKey));
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // The current session can still use Agent when browser storage is unavailable.
  }
  return null;
}

export async function agentRequest(route, { method = 'GET', data, signal, username } = {}) {
  const response = await fetch('/api/agent' + route, {
    method,
    headers: {
      'X-Hydroxide-Agent': '1',
      ...(username && { 'X-Hydroxide-Account': username }),
      ...(data !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal,
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null)
    throw Object.assign(new Error(result?.error || 'Could not reach the local Agent API.'), {
      status: response.status,
    });
  return result;
}
