import { useCallback, useEffect, useRef, useState } from 'react';
import { VOICE_MAX_BYTES, VOICE_MAX_SECONDS } from '../../shared/voice.js';

const barCount = 22;
const speechLevel = 0.02;
const nativeSpeechLevel = 0.035;
const speechFrames = 3;
// A short breath or pause must not send a half-finished question.
const silencePause = 1500;
const noSpeechLimit = 12000;
const meterMissingLimit = 15000;
const mimeTypes = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
const idleBars = () => Array(barCount).fill(0.1);

// Records one spoken question and detects when the speaker stops.
// Android uses its native recorder for a microphone level that does not depend on Web Audio.
export function useAssistantVoice({ enabled, onClip }) {
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const [bars, setBars] = useState(idleBars);
  const session = useRef(null);
  const clipHandler = useRef(onClip);
  clipHandler.current = onClip;
  const stopRef = useRef(() => {});

  const release = useCallback((job) => {
    clearInterval(job.timer);
    job.stream?.getTracks().forEach((track) => track.stop());
    job.stream = null;
    if (job.context && job.context.state !== 'closed') job.context.close().catch(() => {});
    job.context = null;
    job.recorder = null;
    job.native = null;
    job.controller = null;
  }, []);

  const settle = useCallback((job, blob, failure = '') => {
    if (session.current !== job) return;
    session.current = null;
    release(job);
    setBars(idleBars());
    setPhase('idle');
    if (failure) {
      setError(failure);
      return;
    }
    if (!job.heard) {
      setError('I did not hear anything. Tap the microphone and try again.');
      return;
    }
    if (!blob?.size) {
      setError('No audio was captured. Tap the microphone and try again.');
      return;
    }
    if (blob.size > VOICE_MAX_BYTES) {
      setError('The recording is too large. Ask a shorter question.');
      return;
    }
    setError('');
    clipHandler.current?.(blob);
  }, [release]);

  const cancel = useCallback(() => {
    const job = session.current;
    session.current = null;
    if (job) {
      job.native?.cancel();
      job.controller?.abort();
      release(job);
    }
    setPhase('idle');
    setError('');
    setBars(idleBars());
  }, [release]);

  const stop = useCallback(() => {
    const job = session.current;
    if (!job || job.stopping) return;
    job.stopping = true;
    clearInterval(job.timer);
    if (job.native) {
      job.native.stop().then(
        (blob) => settle(job, blob),
        (failure) => settle(job, null, failure?.message || 'The microphone stopped unexpectedly. Try again.'),
      );
      return;
    }
    if (job.recorder?.state !== 'recording') {
      settle(job, null);
      return;
    }
    try {
      job.recorder.stop();
    } catch {
      settle(job, null, 'The microphone stopped unexpectedly. Try again.');
      return;
    }
    job.done?.then(
      (blob) => settle(job, blob),
      () => settle(job, null, 'The microphone stopped unexpectedly. Try again.'),
    );
  }, [settle]);
  stopRef.current = stop;

  const start = useCallback(async () => {
    if (session.current) return;
    if (!enabled) {
      setPhase('error');
      setError('Turn on voice transcription in Hydroxide settings first.');
      return;
    }
    if (!window.hydroxideVoiceCapture && (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)) {
      setPhase('error');
      setError('Voice recording is unavailable on this device.');
      return;
    }
    const job = { heard: false, stopping: false, lastVoice: 0 };
    session.current = job;
    setError('');
    setPhase('opening');
    try {
      if (window.hydroxideVoiceCapture) await beginNative(job);
      else await beginBrowser(job);
      if (session.current !== job) return;
      setPhase('listening');
      monitor(job);
    } catch (failure) {
      if (session.current !== job) return;
      session.current = null;
      release(job);
      setPhase('error');
      setBars(idleBars());
      setError(failure?.name === 'NotAllowedError'
        ? 'Allow microphone access for Hydroxide and try again.'
        : failure?.name === 'NotFoundError'
          ? 'No microphone was found on this device.'
          : failure?.message || 'The microphone did not start.');
    }
  }, [enabled, release]);

  async function beginNative(job) {
    job.controller = new AbortController();
    job.native = await window.hydroxideVoiceCapture.start(job.controller.signal);
    if (session.current !== job) {
      job.native.cancel();
      job.native = null;
      return;
    }
    job.readLevel = () => job.native.level();
  }

  async function beginBrowser(job) {
    job.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    if (session.current !== job) {
      job.stream.getTracks().forEach((track) => track.stop());
      job.stream = null;
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      try {
        job.context = new AudioContext();
        job.context.resume().catch(() => {});
      } catch {
        // The meter is optional; recording continues without it.
      }
    }
    let analyser = null;
    let buffer = null;
    if (job.context) {
      analyser = job.context.createAnalyser();
      analyser.fftSize = 1024;
      job.context.createMediaStreamSource(job.stream).connect(analyser);
      buffer = new Float32Array(analyser.fftSize);
    }
    if (analyser) {
      job.readLevel = () => {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (let index = 0; index < buffer.length; index++) sum += buffer[index] * buffer[index];
        return Math.sqrt(sum / buffer.length);
      };
    } else {
      // No analyser means no silence detection. Cap the clip instead of hanging.
      job.heard = true;
      job.noMeter = true;
      job.readLevel = () => 0;
    }
    const mimeType = mimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
    job.recorder = new MediaRecorder(job.stream, {
      ...(mimeType && { mimeType }),
      audioBitsPerSecond: 64000,
    });
    const chunks = [];
    let bytes = 0;
    job.done = new Promise((resolve) => {
      job.recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        chunks.push(event.data);
        bytes += event.data.size;
        if (bytes > VOICE_MAX_BYTES) stopRef.current();
      };
      job.recorder.onstop = () => resolve(new Blob(chunks, {
        type: job.recorder?.mimeType || chunks[0]?.type || 'audio/webm',
      }));
      job.recorder.onerror = () => resolve(null);
    });
    job.recorder.start(200);
  }

  function monitor(job) {
    const started = performance.now();
    let voiced = 0;
    let reading = false;
    let levels = idleBars();
    job.timer = setInterval(async () => {
      if (session.current !== job || reading) return;
      reading = true;
      try {
        const now = performance.now();
        let level = 0;
        try {
          level = Math.min(1, Math.max(0, Number(await job.readLevel()) || 0));
        } catch (failure) {
          job.levelFailures = (job.levelFailures || 0) + 1;
          if (job.levelFailures >= 3)
            settle(job, null, failure?.message || 'The microphone stopped unexpectedly. Try again.');
          return;
        }
        job.levelFailures = 0;
        // A stop can finish while a level read is pending.
        if (session.current !== job) return;
        const threshold = job.native ? nativeSpeechLevel : speechLevel;
        if (level > threshold) {
          voiced += 1;
          if (voiced >= speechFrames) {
            job.heard = true;
            job.lastVoice = now;
          }
        } else {
          voiced = 0;
        }
        if (job.heard && now - job.lastVoice > silencePause) {
          stopRef.current();
          return;
        }
        levels = [...levels.slice(1), job.heard ? Math.min(1, 0.08 + Math.sqrt(level) * 1.6) : Math.min(level, 0.16)];
        setBars(levels);
        if (now - started > VOICE_MAX_SECONDS * 1000
          || (!job.heard && now - started > noSpeechLimit)
          || (job.noMeter && now - started > meterMissingLimit)) {
          stopRef.current();
        }
      } finally {
        reading = false;
      }
    }, 90);
  }

  useEffect(() => cancel, [cancel]);

  return { phase, error, bars, start, stop, cancel };
}
