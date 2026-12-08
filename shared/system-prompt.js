export const MAX_SYSTEM_PROMPT_LENGTH = 100_000;
export const SYSTEM_PROMPT_MODES = Object.freeze(['default', 'append', 'replace', 'off']);

export function normalizeSystemPromptMode({ systemPromptMode, systemPrompt }) {
  if (SYSTEM_PROMPT_MODES.includes(systemPromptMode)) return systemPromptMode;
  // Older workspaces and API clients used prompt text as additional instructions.
  return typeof systemPrompt === 'string' && systemPrompt.trim() ? 'append' : 'default';
}

export function usesBuiltInSystemPrompt(mode) {
  return mode !== 'replace' && mode !== 'off';
}
