import { useId, useRef, useState } from 'react';
import { CaretDown, Check, Info } from '@phosphor-icons/react';
import { VOICE_FORMATS, VOICE_MAX_SECONDS, normalizeVoice, voiceEndpoint, voiceFormat } from '../../shared/voice.js';
import AndroidAssistantSettings from './AndroidAssistantSettings.jsx';

export default function VoiceSettings({ voice = normalizeVoice(), onChange, account, onSaveCredential, StoredSecret, SecretInput }) {
  const credentialId = useId();
  const listId = useId();
  const trigger = useRef(null);
  const [choosing, setChoosing] = useState(false);
  const provider = voiceFormat(voice.format);
  const azure = voice.format === 'azure';
  const google = voice.format === 'google';
  const custom = voice.format === 'custom';
  const chat = voice.format === 'chat-completions';
  const credential = google ? 'OAuth access token' : 'API key';
  const patch = (changes) => onChange({ ...voice, ...changes });
  const endpointExample = account ? 'https://your-server.example/v1' : 'http://127.0.0.1:8000/v1';

  function closePicker() {
    setChoosing(false);
    trigger.current?.focus();
  }

  function selectProvider(preset) {
    const format = preset?.id || '';
    if (format !== voice.format)
      onChange({ ...normalizeVoice(), format, endpoint: preset?.endpoint || '', model: preset?.model || '' });
    closePicker();
  }

  function changeEndpoint(endpoint) {
    const next = { ...voice, endpoint };
    try {
      if (voiceEndpoint(next).origin !== voiceEndpoint(voice).origin) next.apiKey = '';
    } catch {
      next.apiKey = '';
    }
    if (endpoint !== voice.endpoint) next.hasApiKey = false;
    onChange(next);
  }

  return (
    <>
      <header className="settings-page-heading">
        <h2>Voice</h2>
        <p>Turn microphone recordings into chat messages.</p>
      </header>
      <AndroidAssistantSettings />
      <div className="settings-field settings-web-key" onKeyDown={(event) => {
        if (!choosing || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closePicker();
      }}>
        <span id={`${listId}-label`}>Transcription provider</span>
        <button className="choice-trigger voice-provider-trigger" type="button" ref={trigger}
          aria-labelledby={`${listId}-label ${listId}-value`}
          aria-expanded={choosing} aria-controls={listId} onClick={() => setChoosing(!choosing)}>
          <span id={`${listId}-value`}>{provider?.name || 'Off'}</span>
          <CaretDown size={15} />
        </button>
        <div id={listId} className="voice-provider-options" role="group" aria-labelledby={`${listId}-label`} hidden={!choosing}>
          {VOICE_FORMATS.map((option) => (
            <button key={option.id} className="voice-provider-option" type="button" aria-pressed={option.id === voice.format}
              onClick={() => selectProvider(option)}>
              <span>{option.name}</span>
              {option.id === voice.format && <Check size={16} />}
            </button>
          ))}
          <button className="voice-provider-option" type="button" aria-pressed={!provider} onClick={() => selectProvider()}>
            <span>Off</span>
            {!provider && <Check size={16} />}
          </button>
        </div>
      </div>
      {provider && <>
        {(custom || azure || chat) && <label className="settings-field settings-web-key">
          <span>{chat ? 'Chat Completions endpoint' : 'Transcription endpoint'}</span>
          <input type="url" value={voice.endpoint} maxLength={2048} autoCapitalize="none" spellCheck={false}
            placeholder={azure ? 'https://your-region.stt.speech.microsoft.com/…' : `${endpointExample}/${chat ? 'chat/completions' : 'audio/transcriptions'}`}
            onChange={(event) => changeEndpoint(event.target.value)} />
          {azure && <small>Use your Speech region’s URL ending in /speech/recognition/conversation/cognitiveservices/v1.</small>}
        </label>}
        {!azure && <label className="settings-field settings-web-key">
          <span>{voice.format === 'assemblyai' ? 'Model IDs' : 'Model ID'}</span>
          <input value={voice.model} placeholder={provider.model} maxLength={400} spellCheck={false} autoCapitalize="none"
            onChange={(event) => patch({ model: event.target.value })} />
          {voice.format === 'assemblyai' && <small>Separate fallback models with commas.</small>}
          {chat && <small>Use an OpenAI-compatible model that accepts audio input and returns text.</small>}
        </label>}
        <label className="settings-field settings-web-key">
          <span>Spoken language</span>
          <input value={voice.language} maxLength={64} autoCapitalize="none" spellCheck={false}
            placeholder={azure || google ? 'en-US' : 'Auto-detect'}
            onChange={(event) => patch({ language: event.target.value })} />
          <small>{azure || google ? 'Use a locale such as en-US, es-ES, or fr-CA.' : 'Use a language code such as en, es, or fr.'}</small>
        </label>
        {google && <label className="settings-field settings-web-key">
          <span>Google Cloud quota project ID</span>
          <input value={voice.project} maxLength={128} spellCheck={false} autoCapitalize="none"
            onChange={(event) => patch({ project: event.target.value })} />
        </label>}
        <div className="settings-field settings-web-key">
          <label htmlFor={credentialId}>{credential}{provider.optionalKey ? ' (optional)' : ''}</label>
          {account ? <StoredSecret
            key={`${voice.format}:${voice.endpoint}`}
            id={credentialId}
            label={credential}
            configured={voice.hasApiKey}
            onSave={(value, clear) => onSaveCredential({ voice: { format: voice.format, endpoint: voice.endpoint } }, value, clear)}
          /> : <SecretInput
            key={voice.format}
            id={credentialId}
            value={voice.apiKey}
            label={credential}
            placeholder={provider.optionalKey ? 'Optional' : 'Enter a value'}
            onChange={(event) => patch({ apiKey: event.target.value.slice(0, 10000) })}
          />}
          {google && <small>Use a token with the Cloud Platform scope. Replace it when it expires.</small>}
        </div>
        <div className="settings-note">
          <Info size={19} />
          <p>Recordings up to {VOICE_MAX_SECONDS} seconds are sent to {chat ? 'your chat model' : provider.name} for transcription. Your chat contains the resulting text.</p>
        </div>
      </>}
    </>
  );
}
