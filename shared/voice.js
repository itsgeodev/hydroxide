export const VOICE_MAX_SECONDS = 58;
export const VOICE_MAX_BYTES = 4 * 1024 * 1024;
export const VOICE_REQUEST_BYTES = VOICE_MAX_BYTES + 32 * 1024;
export const VOICE_REQUEST_TIMEOUT = 110_000;

export const VOICE_FORMATS = [
  { id: 'openai', name: 'OpenAI Transcriptions', endpoint: 'https://api.openai.com/v1/audio/transcriptions', model: 'gpt-transcribe' },
  { id: 'groq', name: 'Groq Whisper', endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo' },
  { id: 'mistral', name: 'Mistral Voxtral', endpoint: 'https://api.mistral.ai/v1/audio/transcriptions', model: 'voxtral-mini-transcribe-3', wav: true },
  { id: 'elevenlabs', name: 'ElevenLabs Scribe', endpoint: 'https://api.elevenlabs.io/v1/speech-to-text', model: 'scribe_v2' },
  { id: 'deepgram', name: 'Deepgram', endpoint: 'https://api.deepgram.com/v1/listen', model: 'nova-3' },
  { id: 'assemblyai', name: 'AssemblyAI', endpoint: 'https://api.assemblyai.com/v2', model: 'universal-3-pro, universal-2' },
  { id: 'azure', name: 'Azure Speech', endpoint: '', wav: true },
  { id: 'google', name: 'Google Cloud Speech-to-Text', endpoint: 'https://speech.googleapis.com/v1/speech:recognize', model: 'latest_short', wav: true },
  { id: 'chat-completions', name: 'Audio-capable chat model', endpoint: '', wav: true, optionalKey: true },
  { id: 'custom', name: 'Custom OpenAI-compatible', endpoint: '', model: 'whisper-1', optionalKey: true },
];

export const voiceFormat = (id) => VOICE_FORMATS.find((format) => format.id === id);

export function normalizeVoice(input) {
  if (input == null) return { format: '', endpoint: '', model: '', language: '', project: '', apiKey: '' };
  if (typeof input !== 'object' || Array.isArray(input) ||
      (input.format !== undefined && input.format !== '' && !voiceFormat(input.format)))
    throw new Error('The voice settings are invalid.');
  const limits = { endpoint: 2048, model: 400, language: 64, project: 128, apiKey: 10000 };
  const voice = { format: input.format || '' };
  for (const [key, limit] of Object.entries(limits)) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > limit)
      throw new Error('A voice setting is invalid or exceeds the maximum length.');
    voice[key] = value;
  }
  return voice;
}

export function voiceEndpoint(input) {
  const url = new URL(input.endpoint.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('Use a voice endpoint without credentials, a query string, or a fragment.');
  return url;
}

export function voiceReady(voice) {
  const format = voiceFormat(voice?.format);
  if (!format || !(format.optionalKey || voice.apiKey?.trim() || voice.hasApiKey))
    return false;
  try {
    voiceEndpoint(voice);
    if (format.id === 'chat-completions') return Boolean(voice.model?.trim());
    return voice.format !== 'google' || Boolean(voice.project?.trim());
  } catch {
    return false;
  }
}
