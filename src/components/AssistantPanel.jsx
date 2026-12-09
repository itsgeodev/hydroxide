import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Microphone, Stop, X } from '@phosphor-icons/react';
import ModelPicker from './ModelPicker.jsx';
import Message from './Message.jsx';
import { useAssistantVoice } from '../lib/assistant-voice.js';
import '../assistant.css';

function assistantBridge() {
  return typeof window === 'undefined' ? null : window.hydroxideAssistant;
}

// The native sheet already has the phone-screen height. Set this before the first paint.
if (typeof window !== 'undefined' && window.hydroxideAssistant)
  document.documentElement.classList.add('assistant-native');

export default function AssistantPanel({
  chat,
  busy,
  streamingId,
  status,
  stoppable,
  hasModel,
  voiceReady,
  providers,
  selectedModel,
  onSelectModel,
  onOpenSettings,
  onExpand,
  onRegenerate,
  onStop,
  onTranscribe,
  onSend,
}) {
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const log = useRef(null);
  const swipeStart = useRef(null);
  const swipeDone = useRef(false);
  const closeRef = useRef(null);
  const stick = useRef(true);
  const pending = useRef(null);

  const messages = chat?.messages || [];
  const last = messages[messages.length - 1];

  async function deliver(blob) {
    setStage('transcribing');
    setError('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const heard = (await onTranscribe(blob, controller.signal))?.trim();
      if (controller.signal.aborted) return;
      if (!heard) throw new Error('I did not catch that. Tap the microphone and try again.');
      onSend(heard);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure?.message || 'Could not send the recording.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setStage('');
      }
    }
  }

  const voice = useAssistantVoice({
    enabled: Boolean(hasModel && voiceReady),
    onClip: deliver,
  });
  const listening = voice.phase === 'listening';

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('assistant-mode');
    return () => {
      pending.current?.abort();
      root.classList.remove('assistant-mode');
    };
  }, []);

  useEffect(() => {
    if (!hasModel || !voiceReady) return;
    const timer = setTimeout(() => voice.start(), 520);
    return () => clearTimeout(timer);
    // A new question can start as soon as the assistant opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasModel, voiceReady]);

  useEffect(() => {
    const start = () => {
      if (busy || !hasModel || !voiceReady || stage === 'transcribing') return;
      if (voice.phase !== 'idle' && voice.phase !== 'error') return;
      pending.current?.abort();
      setError('');
      voice.start();
    };
    window.addEventListener('hydroxide-start-listening', start);
    return () => window.removeEventListener('hydroxide-start-listening', start);
  }, [busy, hasModel, voiceReady, stage, voice.phase, voice.start]);

  useEffect(() => {
    const keydown = (event) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('dialog[open], [data-radix-popper-content-wrapper]')) return;
      event.preventDefault();
      closeRef.current?.();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  useEffect(() => {
    if (stick.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length, last?.content, busy]);

  function close() {
    pending.current?.abort();
    voice.cancel();
    const bridge = assistantBridge();
    if (bridge?.close) bridge.close();
    else window.location.assign('/');
  }
  closeRef.current = close;

  function expand() {
    pending.current?.abort();
    voice.cancel();
    onExpand?.();
  }

  function submit(event) {
    event.preventDefault();
    const content = text.trim();
    if (!content || busy || stage === 'transcribing' || !hasModel) return;
    pending.current?.abort();
    voice.cancel();
    setError('');
    setText('');
    try {
      onSend(content);
    } catch (failure) {
      setText(content);
      setError(failure?.message || 'Could not send the message.');
    }
  }

  function toggleVoice() {
    if (busy || !hasModel || !voiceReady || stage === 'transcribing') return;
    if (listening) {
      voice.stop();
      return;
    }
    pending.current?.abort();
    setError('');
    voice.start();
  }

  function touchStart(event) {
    swipeStart.current = event.touches[0]?.clientY ?? null;
    swipeDone.current = false;
  }

  function touchEnd(event) {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start == null || !event.changedTouches[0]) return;
    if (start - event.changedTouches[0].clientY > 20) {
      swipeDone.current = true;
      expand();
    }
  }

  function notchClick() {
    if (swipeDone.current) {
      swipeDone.current = false;
      return;
    }
    expand();
  }

  function modelOpenChange(open) {
    assistantBridge()?.model?.(open);
  }

  const voiceStatus =
    voice.phase === 'opening'
      ? 'Opening the microphone…'
      : listening
        ? 'Listening…'
        : stage === 'transcribing'
          ? 'Writing your words…'
          : '';
  const errorText = error || voice.error;
  const hasConversation = messages.length > 0;

  return (
    <div className={`assistant-root ${hasConversation ? 'has-conversation' : ''}`}>
      <section className="assistant-card" aria-label="Hydroxide assistant">
        <button type="button" className="assistant-notch" onClick={notchClick}
          onTouchStart={touchStart} onTouchEnd={touchEnd}
          onTouchCancel={() => { swipeStart.current = null; }}
          title="Pull up to open Hydroxide" aria-label="Pull up to open Hydroxide">
          <span className="assistant-notch-line" aria-hidden="true" />
        </button>
        <header className="assistant-top">
          <button type="button" className="assistant-brand" onClick={expand}
            title="Open Hydroxide" aria-label="Open Hydroxide">
            <span className="brand-mark assistant-mark" aria-hidden="true" />
            <span className="assistant-word">assistant</span>
          </button>
          <div className="assistant-model">
            <ModelPicker
              providers={providers}
              selected={selectedModel}
              onSelect={onSelectModel}
              onSettings={onOpenSettings}
              disabled={busy}
              label="Assistant model"
              onOpenChange={modelOpenChange}
            />
          </div>
          <button type="button" className="assistant-icon" onClick={close} aria-label="Close assistant">
            <X size={18} />
          </button>
        </header>

        <div
          ref={log}
          className={`assistant-conversation${hasConversation ? '' : ' is-empty'}`}
          onScroll={(event) => {
            const element = event.currentTarget;
            stick.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          }}
        >
          {hasConversation ? (
            <div className="conversation-content">
              {messages.map((message, index) => (
                <Message
                  key={message.id}
                  message={message}
                  streaming={message.id === streamingId}
                  status={status}
                  isLast={index === messages.length - 1}
                  onRetry={onRegenerate}
                />
              ))}
            </div>
          ) : (
            <div className="assistant-empty">
              <span className="brand-mark assistant-empty-mark" aria-hidden="true" />
              <strong>How can I help?</strong>
              <span>
                {!hasModel
                  ? 'Choose a model to start.'
                  : voiceReady
                    ? 'Tap the microphone and talk, or type below.'
                    : 'Type a message below.'}
              </span>
            </div>
          )}
        </div>

        {(voiceStatus || errorText) && (
          <div className="assistant-status-line">
            {voiceStatus && <span className="assistant-voice-status" role="status">{voiceStatus}</span>}
            {errorText && <span className="assistant-error" role="alert">{errorText}</span>}
          </div>
        )}

        <form className="assistant-composer" onSubmit={submit}>
          <label className="visually-hidden" htmlFor="assistant-text">Type a question</label>
          <textarea id="assistant-text" value={text} rows={1} maxLength={100000}
            autoComplete="off" enterKeyHint="send"
            placeholder={hasConversation ? 'Ask a follow-up' : 'Write a message'}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit(event);
              }
            }} />
          <button type="button" className="assistant-mic" onClick={toggleVoice}
            data-active={listening}
            disabled={busy || !hasModel || !voiceReady || stage === 'transcribing'}
            title={voiceReady ? 'Voice message' : 'Turn on voice transcription in Settings'}
            aria-label={listening ? 'Stop listening' : 'Start listening'}>
            {listening ? <Stop size={16} weight="fill" /> : <Microphone size={18} />}
          </button>
          {busy && stoppable ? (
            <button type="button" className="assistant-send assistant-stop"
              onClick={onStop} aria-label="Stop generating" title="Stop generating">
              <Stop size={16} weight="fill" />
            </button>
          ) : (
            <button type="submit" className="assistant-send"
              disabled={!text.trim() || busy || !hasModel}
              aria-label="Send question">
              <ArrowUp size={19} weight="bold" />
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
