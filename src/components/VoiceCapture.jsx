import { Microphone, X } from '@phosphor-icons/react';
import { voiceBars } from '../lib/voice-input.js';
import '../voice.css';

const labels = {
  opening: 'Opening microphone',
  recording: 'Listening',
  ready: 'Recording ready',
  transcribing: 'Transcribing',
  retry: 'Transcription failed',
  failed: 'Recording failed',
};

export default function VoiceCapture({ voice }) {
  const { phase, seconds, error, bars, cancel } = voice;
  if (phase === 'idle') return null;
  return (
    <div className="voice-capture" data-phase={phase}>
      <div className="voice-capture-header">
        <span className="voice-capture-icon"><Microphone size={18} weight="duotone" /></span>
        <div className="voice-capture-label">
          <strong role="status">{labels[phase]}</strong>
          {phase === 'recording' && <small>Send when you’re done</small>}
          {phase === 'ready' && <small>Send or transcribe into your draft</small>}
        </div>
        <button type="button" className="voice-cancel" onClick={cancel} title="Discard recording" aria-label="Discard recording">
          <X size={17} />
        </button>
      </div>
      {['recording', 'ready', 'transcribing'].includes(phase) && (
        <div className="voice-capture-level">
          <time className="voice-time" aria-label={`${seconds} seconds recorded`}>0:{String(seconds).padStart(2, '0')}</time>
          <div className="voice-wave" ref={bars} aria-hidden="true">
            {voiceBars.map((index) => <span key={index} style={{ '--contour': 0.12 + 0.13 * Math.sin(index * 0.46) ** 2 }} />)}
          </div>
        </div>
      )}
      {error && <p className="voice-error" role="alert">{error}</p>}
    </div>
  );
}
