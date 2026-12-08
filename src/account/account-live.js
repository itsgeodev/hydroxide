import { useCallback, useEffect, useRef, useState } from 'react';
import { LIVE_TOPICS, livePreferences, modelState, sessionState } from './live-sync.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const emptyActivity = [];
const usableModel = (state, model) => model && state.settings.providers.some((provider) =>
  provider.id === model.providerId && provider.enabled !== false &&
  provider.models.some((entry) => entry.id === model.modelId && entry.enabled !== false));

export function useAccountLive(account, latest, setWorkspace, pull) {
  const username = account?.username;
  const key = `hydroxide.live.v1:${username}`;
  const [preferences, setPreferences] = useState(() => {
    try { return livePreferences(JSON.parse(localStorage.getItem(key))); }
    catch { return livePreferences(); }
  });
  const [connected, setConnected] = useState(false);
  const [activity, setActivity] = useState(emptyActivity);
  const socket = useRef(null);
  const remote = useRef({});
  const pending = useRef({});
  const applying = useRef(false);
  const sendTimer = useRef();
  const topics = LIVE_TOPICS.filter((topic) => preferences[topic]).join(',');

  function toggle(topic, checked) {
    if (!checked) delete pending.current[topic];
    const next = { ...preferences, [topic]: checked };
    setPreferences(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the in-memory choice. */ }
  }

  useEffect(() => {
    if (!username) return;
    const update = (event) => {
      if (event.key !== key) return;
      let next;
      try { next = livePreferences(JSON.parse(event.newValue)); } catch { return; }
      for (const topic of LIVE_TOPICS) if (!next[topic]) delete pending.current[topic];
      setPreferences(next);
    };
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  }, [key, username]);

  const send = useCallback(() => {
    if (socket.current?.readyState !== WebSocket.OPEN || !connected) return;
    for (const [type, value] of Object.entries(pending.current)) {
      if (preferences[type] && !same(value, remote.current[type])) {
        socket.current.send(JSON.stringify({ type, value }));
        remote.current[type] = value;
      }
      delete pending.current[type];
    }
  }, [connected, preferences]);

  const deviceChanged = useCallback((before, next) => {
    if (!username || applying.current) return;
    if (preferences.session && (before.currentChatId !== next.currentChatId ||
        before.draft !== next.draft || before.webEnabled !== next.webEnabled)) {
      pending.current.session = sessionState(next);
      clearTimeout(sendTimer.current);
      sendTimer.current = setTimeout(send, 400);
    }
  }, [username, preferences, send]);

  function selectModel(selection) {
    if (!username || !preferences.model) return;
    pending.current.model = modelState(selection);
    send();
  }

  useEffect(send, [send]);

  useEffect(() => {
    const model = remote.current.model;
    if (preferences.model && !Object.hasOwn(pending.current, 'model') &&
        usableModel(latest.current, model) && !same(latest.current.selectedModel, model))
      setWorkspace((state) => ({ ...state, selectedModel: model }));
  });

  useEffect(() => {
    if (!username || !topics) return;
    let retry;
    let stopped = false;
    let expired = false;
    let delay = 2000;
    const requested = topics.split(',');
    const apply = (type, value) => {
      remote.current[type] = value;
      if (Object.hasOwn(pending.current, type)) return;
      applying.current = true;
      try {
        if (type === 'model') {
          if (usableModel(latest.current, value) && !same(latest.current.selectedModel, value))
            setWorkspace((state) => ({ ...state, selectedModel: value }));
        } else if (!same(sessionState(latest.current), value)) {
          setWorkspace((state) => ({ ...state, ...value }));
        }
      } finally {
        applying.current = false;
      }
    };
    const connect = () => {
      if (stopped || expired || socket.current || document.visibilityState !== 'visible') return;
      const url = new URL('/api/account/live', location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('account', username);
      for (const topic of requested) url.searchParams.append('topic', topic);
      const ws = new WebSocket(url);
      socket.current = ws;
      ws.onmessage = ({ data }) => {
        if (stopped || socket.current !== ws) return;
        let event;
        try { event = JSON.parse(data); } catch { return; }
        if (event.type === 'hello') {
          delay = 2000;
          for (const type of ['model', 'session']) {
            if (!requested.includes(type)) continue;
            if (Object.hasOwn(event, type)) apply(type, event[type]);
            else if (!Object.hasOwn(pending.current, type))
              pending.current[type] = type === 'model' ? modelState(latest.current.selectedModel) : sessionState(latest.current);
          }
          setActivity(event.activity || emptyActivity);
          if (requested.includes('chats') || requested.includes('settings')) pull();
          setConnected(true);
        } else if (event.type === 'workspace') {
          pull(event.revision);
        } else if (event.type === 'generation' && requested.includes('generation')) {
          setActivity((current) => [
            ...current.filter((item) => item.expires > Date.now() &&
              (item.chatId !== event.activity.chatId || item.messageId !== event.activity.messageId)),
            { ...event.activity, finished: event.finished },
          ]);
        } else if (['model', 'session'].includes(event.type) && requested.includes(event.type)) {
          apply(event.type, event.value);
        }
      };
      ws.onclose = ({ code }) => {
        if (stopped || socket.current !== ws) return;
        socket.current = null;
        setConnected(false);
        expired = code === 4401;
        if (expired || document.visibilityState !== 'visible') return;
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 120_000);
      };
    };
    connect();
    const wake = () => { clearTimeout(retry); connect(); };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(sendTimer.current);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      socket.current?.close();
      socket.current = null;
      remote.current = {};
      setConnected(false);
      setActivity(emptyActivity);
    };
  }, [username, topics, latest, setWorkspace, pull]);

  useEffect(() => {
    if (!activity.length) return;
    const delay = Math.min(...activity.map(({ expires }) => expires)) - Date.now();
    const timer = setTimeout(() => setActivity((items) =>
      items.filter(({ expires }) => expires > Date.now())), Math.max(1, delay));
    return () => clearTimeout(timer);
  }, [activity]);

  return { preferences, toggle, connected, activity: preferences.generation ? activity : emptyActivity, deviceChanged, selectModel };
}
