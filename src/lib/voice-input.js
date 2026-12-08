import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { VOICE_MAX_BYTES, VOICE_MAX_SECONDS } from '../../shared/voice.js';

const mimeTypes = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
const barCount = 40;
export const voiceBars = Array.from({ length: barCount }, (_, index) => index);
const idle = { phase: 'idle', seconds: 0, error: '' };

function release(job) {
  clearInterval(job.timer);
  clearInterval(job.meter);
  cancelAnimationFrame(job.frame);
  job.stream?.getTracks().forEach((track) => track.stop());
  job.stream = null;
  if (job.context && job.context.state !== 'closed') job.context.close().catch(() => {});
  job.context = null;
}

function waveform(bars) {
  const levels = Array(barCount).fill(0.1);
  return (volume) => {
    if (!bars.current) return;
    levels.push(Math.min(1, 0.1 + Math.sqrt(volume) * 1.8));
    levels.shift();
    for (const [index, bar] of Array.from(bars.current.children).entries())
      bar.style.setProperty('--signal', levels[index]);
  };
}

function measure(job, bars) {
  try {
    const context = job.context;
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    context.createMediaStreamSource(job.stream).connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    const draw = waveform(bars);
    let last = 0;
    function frame(now) {
      if (now - last >= 42 && bars.current) {
        analyser.getFloatTimeDomainData(buffer);
        const rms = Math.sqrt(buffer.reduce((sum, value) => sum + value * value, 0) / buffer.length);
        draw(rms);
        last = now;
      }
      job.frame = requestAnimationFrame(frame);
    }
    job.frame = requestAnimationFrame(frame);
  } catch {
    // Voice capture still works when the browser cannot start the visual meter.
  }
}

async function microphoneStream(signal) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
  } catch (error) {
    if (signal.aborted || !['NotReadableError', 'OverconstrainedError'].includes(error.name)) throw error;
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

export async function voiceWav(blob) {
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error('This browser cannot convert the recording to WAV.');
  const rate = 16000;
  const decoded = await new OfflineContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer());
  const length = decoded.length;
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const label = (offset, text) => Array.from(text).forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
  label(0, 'RIFF');
  view.setUint32(4, view.byteLength - 8, true);
  label(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, length * 2, true);
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  for (let index = 0; index < length; index++) {
    const sample = Math.max(-1, Math.min(1, channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length));
    view.setInt16(44 + index * 2, sample * (sample < 0 ? 32768 : 32767), true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export function useVoiceInput(scope, motion) {
  const [status, setStatus] = useState(idle);
  const bars = useRef(null);
  const active = useRef(null);

  function dispose() {
    const job = active.current;
    active.current = null;
    if (!job) return;
    job.controller.abort();
    job.cancelCapture?.();
    release(job);
  }

  function cancel() {
    dispose();
    setStatus(idle);
  }

  useLayoutEffect(() => {
    setStatus(idle);
    return dispose;
  }, [scope]);

  useEffect(() => {
    const hidden = () => {
      if (document.hidden && active.current?.phase === 'recording') cancel();
    };
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  function update(job, phase, error = '') {
    if (active.current !== job) return;
    job.phase = phase;
    setStatus({ phase, seconds: job.seconds, error });
  }

  function completeCapture(job, blob, error = '') {
    if (job.captureComplete) return job.audio;
    job.captureComplete = true;
    release(job);
    job.audio = blob?.size && blob.size <= VOICE_MAX_BYTES ? blob : null;
    job.captureError = error || (blob?.size > VOICE_MAX_BYTES ? 'The recording reached the audio size limit.' : 'No audio was captured.');
    if (job.phase === 'recording')
      update(job, job.audio ? 'ready' : 'failed', job.audio ? '' : job.captureError);
    return job.audio;
  }

  async function captureAndroid(job) {
    const recorder = await window.hydroxideVoiceCapture.start(job.controller.signal);
    if (active.current !== job) {
      recorder.cancel();
      return;
    }
    job.stop = () => {
      clearInterval(job.meter);
      job.finished ??= recorder.stop().then(
        (blob) => completeCapture(job, blob),
        (error) => completeCapture(job, null, error.message),
      );
    };
    if (motion) {
      const draw = waveform(bars);
      let measuring = false;
      job.meter = setInterval(async () => {
        if (measuring) return;
        measuring = true;
        try {
          const level = await recorder.level();
          if (active.current === job && job.phase === 'recording') draw(level);
        } catch {
          clearInterval(job.meter);
        } finally {
          measuring = false;
        }
      }, 70);
    }
  }

  async function captureBrowser(job) {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      throw new Error('Microphone recording requires a supported browser on HTTPS or localhost.');
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (motion && AudioContext) {
      try {
        job.context = new AudioContext();
        job.context.resume().catch(() => {});
      } catch {
        // A blocked meter should never stop capture.
      }
    }
    job.stream = await microphoneStream(job.controller.signal);
    if (active.current !== job) return release(job);
    const mimeType = mimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(job.stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64000 });
    job.stop = () => {
      if (recorder.state === 'recording') recorder.stop();
    };
    job.cancelCapture = job.stop;
    const chunks = [];
    let bytes = 0;
    job.finished = new Promise((resolve) => {
      recorder.ondataavailable = (event) => {
        if (!event.data.size || active.current !== job) return;
        chunks.push(event.data);
        bytes += event.data.size;
        if (bytes > VOICE_MAX_BYTES) job.stop();
      };
      recorder.onstop = () => resolve(completeCapture(job, new Blob(chunks, {
        type: recorder.mimeType || chunks[0]?.type,
      })));
      recorder.onerror = () => resolve(completeCapture(job, null, 'The microphone stopped unexpectedly. Start a new recording.'));
    });
    recorder.start(250);
    if (job.context) measure(job, bars);
  }

  async function start() {
    if (active.current) return;
    const job = { controller: new AbortController(), seconds: 0, phase: 'opening' };
    active.current = job;
    update(job, 'opening');
    try {
      if (window.hydroxideVoiceCapture) await captureAndroid(job);
      else await captureBrowser(job);
      if (active.current !== job) return;
      const started = performance.now();
      job.timer = setInterval(() => {
        const seconds = Math.min(VOICE_MAX_SECONDS, Math.floor((performance.now() - started) / 1000));
        if (seconds !== job.seconds) {
          job.seconds = seconds;
          if (job.phase === 'recording') update(job, 'recording');
        }
        if (seconds >= VOICE_MAX_SECONDS) job.stop();
      }, 150);
      update(job, 'recording');
    } catch (error) {
      release(job);
      const message = error.name === 'NotAllowedError' ? 'Allow microphone access in your browser or device settings and try again.'
        : error.name === 'NotFoundError' ? 'Connect a microphone and try again.'
        : error.name === 'NotReadableError' ? 'The microphone is unavailable. Check whether another app is using it.'
        : error.message || 'Could not start the microphone.';
      update(job, 'failed', message);
    }
  }

  async function finish(transcribe, done) {
    const job = active.current;
    if (!job || !['recording', 'ready', 'retry'].includes(job.phase)) return;
    update(job, 'transcribing');
    let text;
    try {
      job.stop();
      const blob = job.audio || await job.finished;
      if (!blob) throw new Error(job.captureError || 'No audio was captured. Start a new recording.');
      if (job.controller.signal.aborted) return;
      text = await transcribe(blob, job.controller.signal);
    } catch (error) {
      update(job, job.audio ? 'retry' : 'failed', error.message || 'Transcription failed.');
      return;
    }
    if (active.current !== job) return;
    cancel();
    done(text);
  }

  return { ...status, active, bars, start, cancel, finish };
}
