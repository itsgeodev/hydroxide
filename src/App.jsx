import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ArrowUp,
  ArrowDown,
  ArrowRight,
  CaretRight,
  ChatCircle,
  Check,
  DotsThree,
  DownloadSimple,
  GearSix,
  GitDiff,
  Globe,
  Lightning,
  MagnifyingGlass,
  Microphone,
  Paperclip,
  PencilSimple,
  Plus,
  ShieldCheck,
  SidebarSimple,
  Stop,
  Trash,
  Warning,
  X,
} from '@phosphor-icons/react';
import ModelPicker from './components/ModelPicker.jsx';
import ChatCosts from './components/ChatCosts.jsx';
import Message from './components/Message.jsx';
import WorkspaceMode from './components/WorkspaceMode.jsx';
import ChoiceMenu from './components/ChoiceMenu.jsx';
import VoiceCapture from './components/VoiceCapture.jsx';
import AssistantPanel from './components/AssistantPanel.jsx';
import { useVoiceInput, voiceWav } from './lib/voice-input.js';
import AppDialog, { ConfirmationDialog } from './components/AppDialog.jsx';
import BackupImportDialog from './components/BackupImportDialog.jsx';
import { AgentActivity, AgentDialogs, AgentProjectMenu, AgentTranscript, useAgentWorkspace } from './components/AgentWorkspace.jsx';
import AgentLaunch from './components/AgentLaunch.jsx';
import AgentDotField from './components/AgentDotField.jsx';
import { agentPreference, APPROVAL_MODES } from './lib/agent.js';
import { AgentConnectionNotice, AgentDevicePicker, AgentDevicesSettings, useAgentDevices } from './components/AgentDevices.jsx';
import { AgentExtensionsSettings, useAgentExtensions } from './components/AgentExtensions.jsx';
import { accounts, touchLayout } from '#workspace-edition';
import brandMark from './assets/hydroxide.svg?raw';
import {
  FlowField,
  playInteraction,
  useVisualEffects,
} from './components/WorkspaceEffects.jsx';
import {
  STORAGE_KEY,
  emptyWorkspace,
  loadWorkspace,
  localTitle,
  saveWorkspace,
  serializeBackup,
  serializeCategoryBackup,
  validateCategoryBackup,
  validateWorkspace,
} from './lib/storage.js';
import { ModelIcon } from './lib/providers.jsx';
import { inferModelKind } from '../shared/model-capabilities.js';
import { MAX_CHAT_IMAGES_PER_MESSAGE } from '../shared/chat-images.js';
import { recordChatCost } from '../shared/model-pricing.js';
import { WEB_PROVIDERS } from '../shared/web-search.js';
import { voiceFormat, voiceReady } from '../shared/voice.js';
import {
  conversationMessages,
  conversationMarkdown,
  imageIds,
  normalizeImageRequest,
} from '../shared/image-requests.js';
import {
  deleteImages,
  exportImages,
  getImage,
  putImages,
  saveImages,
  validateImageBackup,
} from './lib/media-store.js';
import { useGenerationJobs } from './lib/generation-jobs.js';
import { loadConversationImages, prepareChatImage } from './lib/chat-images.js';
import { useSidebarSwipe } from './lib/sidebar-swipe.js';
import {
  applyColorSettings,
  clearAppliedColorSettings,
} from './lib/theme.js';
import './settings.css';

const Settings = lazy(() => import('./components/Settings.jsx'));
const ImageGenerationCard = lazy(() => import('./components/ImageGenerationCard.jsx'));
const compactQuery = '(max-width: 800px)';
const useAccountWorkspace = accounts?.useWorkspace ?? (() => null);
const useTouchLayout = touchLayout?.useLayout ?? (() => false);
const assistantRequested = () => new URLSearchParams(window.location.search).get('assistant') === '1';
const BackupPassword = accounts?.BackupPassword;
const approvalOptions = APPROVAL_MODES.map(({ id, label }) => ({ value: id, label }));

function download(content, filename, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App({ account: session = null, onSignOut, onConnectAccount }) {
  const account = accounts ? session : null;
  // Read before the sidebar state initializer: it runs during this render.
  const [assistantMode] = useState(assistantRequested);
  const [assistantExpanded, setAssistantExpanded] = useState(false);
  const modifierKey = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Command' : 'Ctrl';
  const [workspace, updateWorkspace] = useState(() => {
    if (account) return accounts.loadWorkspace(account, !touchLayout?.matches());
    try {
      return loadWorkspace();
    } catch {
      let preserved = false;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          localStorage.setItem(`${STORAGE_KEY}.recovery`, raw);
          preserved = true;
        }
      } catch {}
      return {
        ...emptyWorkspace(),
        storageLocked: !preserved,
        loadError: preserved
          ? 'Saved data could not be read. The original was preserved in local recovery storage. Import a backup to restore it.'
          : 'Device storage is unavailable. Export your work before leaving this page.',
      };
    }
  });
  const [settingsTab, setSettingsTab] = useState(null);
  const assistantCompact = assistantMode && !assistantExpanded;
  const assistantPanelVisible = assistantCompact && !settingsTab;
  const [agentCapabilities, setAgentCapabilities] = useState(null);
  const localAgent = agentCapabilities?.agent === true;
  const agentEnabled = localAgent || (!!account && agentCapabilities?.remoteAgent === true);
  const [mode, setMode] = useState('chat');
  const [classifier, setClassifier] = useState(() => agentPreference('classifier'));
  const showAgent = agentEnabled && mode === 'agent';
  const agentDevices = useAgentDevices({ account, local: localAgent, visible: showAgent || !!settingsTab });
  const [confirmation, setConfirmation] = useState(null);
  const confirmationPending = useRef(false);
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const mobileLayout = useTouchLayout();
  const sidebarOverlay = compact || mobileLayout;
  const [sidebarOpen, setSidebarOpen] = useState(() => !sidebarOverlay && !assistantCompact);
  const sidebarModal = sidebarOverlay && sidebarOpen;
  const [chatMenuId, setChatMenuId] = useState(null);
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState('');
  const chatJobs = useGenerationJobs();
  const imageJobs = useGenerationJobs();
  const [importingWorkspace, setImportingWorkspace] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [backupPassword, setBackupPassword] = useState(null);
  const passwordRequest = useRef(null);
  const importLock = useRef(false);
  const [completionStatus, setCompletionStatus] = useState('');
  const [assistantChatId, setAssistantChatId] = useState(null);
  const assistantChat = useRef(null);
  const [toast, setToast] = useState(workspace.loadError || '');
  const [showNewResponse, setShowNewResponse] = useState(false);
  const [rename, setRename] = useState(null);
  const [agentLaunch, setAgentLaunch] = useState(null);
  const [imageDraft, setImageDraft] = useState([]);
  const [imageTaskStatus, setImageTaskStatus] = useState('');
  const [imageFeedback, setImageFeedback] = useState('');
  const imagePicker = useRef(null);
  const imageTask = useRef(null);
  const composer = useRef(null),
    composerDock = useRef(null),
    composerShell = useRef(null),
    composerStart = useRef(null),
    conversation = useRef(null),
    sidebar = useRef(null),
    main = useRef(null),
    appSurface = useRef(null),
    sidebarTrigger = useRef(null),
    nearBottom = useRef(true);
  const latestWorkspace = useRef(workspace);
  const linkedChatId = useRef(new URLSearchParams(window.location.search).get('chat'));
  const workspaceChanged = useRef(null);
  const freshMessages = useRef(new Set());
  const setWorkspace = useCallback((update) => {
    const before = latestWorkspace.current;
    const next = typeof update === 'function' ? update(before) : update;
    latestWorkspace.current = next;
    updateWorkspace(next);
    workspaceChanged.current?.(before, next);
  }, []);
  const agentExtensions = useAgentExtensions({
    account, connection: agentDevices, workspace, setWorkspace,
    visible: showAgent || settingsTab === 'agent',
  });
  const cloud = useAccountWorkspace(account, latestWorkspace, setWorkspace);
  workspaceChanged.current = cloud?.workspaceChanged;
  const images = useMemo(() => account
    ? accounts.createMedia(account.username)
    : { getImage, saveImages, putImages, deleteImages, exportImages }, [account]);
  const { settings, chats, currentChatId, selectedModel, draft } = workspace;
  useLayoutEffect(resetImageDraft, [currentChatId]);
  const webEnabled = workspace.webEnabled ?? settings.webSearch.enabled;
  const setDraft = (draft) => setWorkspace((current) => current.draft === draft ? current : { ...current, draft });
  const setWebEnabled = (webEnabled) => setWorkspace((current) => current.webEnabled === webEnabled ? current : { ...current, webEnabled });
  const motionEnabled = useVisualEffects(settings.effects !== false);
  useSidebarSwipe(appSurface, sidebar, sidebarOverlay, sidebarOpen, motionEnabled, setSidebarOpen);
  const searchProvider = settings.webSearch.provider;
  const searchProviderName = searchProvider === 'exa' ? 'Exa' : 'Tavily';
  const activeChat = chats.find((c) => c.id === currentChatId);
  const remoteJob = (chatId, kind) => cloud?.live.activity.findLast(
    (job) => job.chatId === chatId && job.kind === kind && !job.finished,
  );
  const localGeneration = chatJobs.jobs.get(currentChatId);
  const localImageGeneration = imageJobs.jobs.get(currentChatId);
  const generation = localGeneration || remoteJob(currentChatId, 'chat');
  const imageGeneration = localImageGeneration || remoteJob(currentChatId, 'image');
  const status = generation?.status || '';
  const remoteCompletion = cloud?.live.activity.findLast(
    (job) => job.chatId === currentChatId && job.finished,
  );
  const selectedProvider = settings.providers.find(
    (p) => p.id === selectedModel?.providerId && p.enabled !== false,
  );
  const selectedModelData = selectedProvider?.models.find(
    (m) => m.id === selectedModel?.modelId && m.enabled !== false && inferModelKind(m) === 'chat',
  );
  const model = selectedModelData
    ? { ...selectedModelData, name: selectedModelData.name?.trim() || selectedModelData.id }
    : null;
  const updateSettings = (next) => setWorkspace((w) => ({
    ...w,
    settings: next,
    webEnabled: w.settings.webSearch.enabled === next.webSearch.enabled ? w.webEnabled : null,
  }));
  const showSettings = useCallback((tab = 'providers') => setSettingsTab(tab), []);
  function confirmAction(options) {
    if (confirmationPending.current) return Promise.resolve(false);
    confirmationPending.current = true;
    return new Promise((resolve) => setConfirmation({ ...options, resolve }));
  }
  const agent = useAgentWorkspace({
    visible: showAgent, providers: settings.providers, classifier, fallbackModel: selectedModel,
    connection: agentDevices, beforeRun: account ? cloud?.flush : null,
    web: webEnabled ? { enabled: true, provider: searchProvider, ...(!account && { apiKey: settings[searchProvider].apiKey }) } : null,
    scroll: conversation, nearBottom, confirm: confirmAction, onSettings: showSettings,
    onLaunch: () => {
      if (!motionEnabled) return;
      const shell = composerShell.current;
      if (!shell) return;
      if (!agent.sessionId) {
        composerStart.current = { agent: true, top: shell.getBoundingClientRect().top };
      }
      setAgentLaunch(performance.now());
    },
  });
  const visibleDraft = showAgent ? agent.draft : draft;
  const visibleChatId = showAgent ? agent.sessionId : currentChatId;
  const visibleChatTitle = showAgent
    ? agent.snapshot?.session.title || agent.sessions.find((item) => item.id === visibleChatId)?.title
    : activeChat?.title;
  const hasConversation = showAgent ? Boolean(agent.sessionId || agent.starting) : Boolean(activeChat);
  const showFullAccessWarning = showAgent && agent.fullAccess && !hasConversation;
  const agentRunning = agent.busy || agent.starting;
  const agentWaiting = !!(agent.snapshot?.questions.length || agent.snapshot?.approvals.some((request) => !request.checking));
  const composerModel = showAgent ? agent.model : model;
  const composerBusy = showAgent ? agentRunning || agent.working || !agent.ready
    : Boolean(generation || imageTaskStatus) || importingWorkspace;
  const voiceConnection = settings.voice;
  const assistantChatData = assistantChatId ? chats.find((chat) => chat.id === assistantChatId) : null;
  const assistantJob = assistantChatId ? chatJobs.jobs.get(assistantChatId) : null;
  const assistantRemote = assistantChatId ? remoteJob(assistantChatId, 'chat') : null;
  const assistantBusy = Boolean(assistantJob || assistantRemote);
  const assistantStreamingId = assistantJob?.messageId || assistantRemote?.messageId || '';
  const assistantStatus = assistantJob?.status || assistantRemote?.status || '';
  const voice = useVoiceInput(JSON.stringify([showAgent, currentChatId, voiceConnection?.format, voiceConnection?.endpoint]), motionEnabled);
  const startComposerVoiceRef = useRef(null);
  const voiceCaptured = ['recording', 'ready', 'retry'].includes(voice.phase);
  const voiceWaiting = ['opening', 'transcribing'].includes(voice.phase);
  const micLabel = voice.phase === 'retry' ? 'Retry transcription'
    : voiceCaptured ? 'Transcribe into draft' : 'Record voice message';
  const sendLatest = useRef(null);
  sendLatest.current = send;
  function switchMode(next) {
    if (next === 'agent' && !showAgent) agent.openHome();
    setChatMenuId(null);
    setMode(next);
  }
  const notify = useCallback((message) => setToast(message), []);
  const requestProvider = (provider) => account ? { providerId: provider.id } : { provider };
  async function connectionFetch(path, options) {
    if (!account) return fetch(path, options);
    if (path.startsWith('/api/models')) await cloud.flush();
    return fetch(path, {
      ...options,
      headers: { ...options.headers, 'X-Hydroxide-Account': account.username },
    });
  }
  async function transcribeClip(blob, signal) {
    const descriptor = { format: voiceConnection.format, endpoint: voiceConnection.endpoint };
    if (voiceFormat(descriptor.format)?.wav) blob = await voiceWav(blob);
    if (account) await cloud.flush();
    if (signal?.aborted) throw signal.reason;
    const body = new FormData();
    body.set('audio', blob, 'recording');
    body.set('connection', JSON.stringify(account ? descriptor : voiceConnection));
    const response = await connectionFetch('/api/transcriptions', { method: 'POST', body, signal });
    const result = await response.json().catch(() => null);
    if (!response.ok || typeof result?.text !== 'string' || !result.text.trim())
      throw new Error(result?.error || 'Could not transcribe the recording. Try again.');
    return result.text;
  }
  function finishVoice(sendAfter) {
    voice.finish((blob, signal) => transcribeClip(blob, signal), (text) => {
      const draftText = latestWorkspace.current.draft.trimEnd();
      const content = [draftText, text].filter(Boolean).join('\n').slice(0, 100000);
      setDraft(content);
      if (sendAfter) sendLatest.current(undefined, content);
      else requestAnimationFrame(() => composer.current?.focus());
    });
  }
  function startComposerVoice() {
    if (showAgent || composerBusy || voiceWaiting || voiceCaptured) return;
    if (!voiceReady(voiceConnection)) {
      showSettings('voice');
      return;
    }
    voice.cancel();
    voice.start();
  }
  startComposerVoiceRef.current = startComposerVoice;
  function submitComposer(event) {
    if (showAgent) return agent.submit(event);
    event?.preventDefault();
    if (composerBusy) return;
    const phase = voice.active.current?.phase;
    if (['opening', 'transcribing'].includes(phase)) return;
    if (['recording', 'ready', 'retry'].includes(phase)) return finishVoice(true);
    if (phase === 'failed') voice.cancel();
    send();
  }
  const askBackupPassword = () => new Promise((resolve) => {
    if (passwordRequest.current) return resolve(null);
    passwordRequest.current = resolve;
    setBackupPassword(true);
  });

  async function signOut() {
    try {
      if (chatJobs.current.current.size || imageJobs.current.current.size || imageTask.current || importLock.current)
        throw new Error('Wait for running tasks to finish before signing out.');
      await cloud.flush();
      await accounts.request('logout', { method: 'POST', username: account.username });
      onSignOut();
    } catch (error) {
      if (error.status === 401) onSignOut();
      else notify(error.message);
    }
  }

  function saveCredential({ providerId, baseUrl, headerId, searchId, voice: voiceTarget }, value, clear) {
    return cloud.commit((current) => {
      const patch = { apiKey: value, clearApiKey: clear };
      if (voiceTarget) {
        const voice = current.settings.voice;
        if (voice?.format !== voiceTarget.format || voice.endpoint !== voiceTarget.endpoint)
          throw new Error('The transcription connection changed. Check it and save the credential again.');
        return { ...current, settings: { ...current.settings, voice: { ...voice, ...patch } } };
      }
      if (searchId) return { ...current, settings: {
        ...current.settings, [searchId]: patch,
      } };
      const provider = current.settings.providers.find((item) => item.id === providerId);
      if (!provider || provider.baseUrl !== baseUrl)
        throw new Error('The provider URL changed. Check it and save the credential again.');
      if (headerId && !provider.customHeaders.some((header) => header.id === headerId))
        throw new Error('This header was removed on another device.');
      const updated = headerId ? {
        ...provider,
        customHeaders: provider.customHeaders.map((header) => header.id === headerId
          ? { ...header, value, clearValue: clear } : header),
      } : { ...provider, ...patch };
      return { ...current, settings: { ...current.settings,
        providers: current.settings.providers.map((item) => item.id === providerId ? updated : item),
      } };
    });
  }

  const addCloudProvider = (provider) => cloud.commit((current) => ({
    ...current, settings: { ...current.settings, providers: [...current.settings.providers, provider] },
  }));

  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const root = document.documentElement;
    const favicon = document.querySelector('link[rel="icon"]');
    const faviconFallback = favicon?.href;
    const themeColor = document.querySelector('meta[name="theme-color"]:not([media])');
    const apply = () => {
      const { palette } = applyColorSettings(settings.colors, root, media.matches);
      const paletteStyle = `<style>svg{--accent:${palette.accent};--on-accent:${palette.onAccent}}</style>`;
      const svg = brandMark.replace('>', `>${paletteStyle}`);
      const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      root.style.setProperty('--brand-image', `url("${url}")`);
      if (favicon) favicon.href = url;
      if (themeColor) themeColor.content = palette.page;
      touchLayout?.updateIcon(palette);
    };
    apply();
    const update = () => {
      if (settings.colors?.mode === 'system') apply();
    };
    media.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
      clearAppliedColorSettings(root);
      root.style.removeProperty('--brand-image');
      if (favicon) favicon.href = faviconFallback;
      themeColor?.removeAttribute('content');
    };
  }, [settings.colors]);

  useEffect(() => {
    // Radix menus live outside the app element; preferences cover those too.
    document.documentElement.classList.toggle('effects-off', settings.effects === false);
    document.documentElement.classList.toggle('effects-paused', !motionEnabled);
    return () => {
      document.documentElement.classList.remove('effects-off', 'effects-paused');
    };
  }, [settings.effects, motionEnabled]);

  useEffect(() => {
    let lastSaved = null;
    const persist = () => {
      const current = latestWorkspace.current;
      if (current.storageLocked || current === lastSaved) return;
      if (account && lastSaved && current.currentChatId === lastSaved.currentChatId &&
          current.draft === lastSaved.draft && current.selectedModel === lastSaved.selectedModel &&
          current.webEnabled === lastSaved.webEnabled) return;
      try {
        if (account) accounts.saveWorkspace(account.username, current);
        else saveWorkspace(current);
        lastSaved = current;
      } catch {
        setToast('Your device storage is full or unavailable. Export a backup to keep your work.');
      }
    };
    const timer = setInterval(persist, 500);
    const onVisibility = () => { if (document.hidden) persist(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', persist);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', persist);
      persist();
    };
  }, [account]);
  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    setSidebarOpen(!sidebarOverlay && !assistantCompact);
  }, [sidebarOverlay, assistantCompact]);
  useEffect(() => {
    if (!assistantMode) return;
    window.hydroxideAssistant?.settings?.(Boolean(settingsTab));
  }, [assistantMode, settingsTab]);
  useEffect(() => {
    if (!assistantMode) return;
    window.hydroxideAssistant?.conversation?.(Boolean(assistantChatData?.messages.length));
  }, [assistantMode, assistantChatData?.messages.length]);
  useEffect(() => {
    const start = () => {
      if (assistantPanelVisible) return;
      if (settingsTab) {
        const panelWillStart = assistantMode && !assistantExpanded;
        setSettingsTab(null);
        if (!panelWillStart)
          requestAnimationFrame(() => startComposerVoiceRef.current?.());
        return;
      }
      startComposerVoiceRef.current?.();
    };
    window.addEventListener('hydroxide-start-listening', start);
    return () => window.removeEventListener('hydroxide-start-listening', start);
  }, [assistantPanelVisible, assistantMode, assistantExpanded, settingsTab]);
  useEffect(() => {
    const expand = () => {
      if (assistantChat.current) {
        setWorkspace((current) => current.currentChatId === assistantChat.current
          ? current
          : { ...current, currentChatId: assistantChat.current });
      }
      setAssistantExpanded(true);
    };
    const collapse = () => setAssistantExpanded(false);
    window.addEventListener('hydroxide-assistant-expand', expand);
    window.addEventListener('hydroxide-assistant-collapse', collapse);
    window.addEventListener('popstate', collapse);
    return () => {
      window.removeEventListener('hydroxide-assistant-expand', expand);
      window.removeEventListener('hydroxide-assistant-collapse', collapse);
      window.removeEventListener('popstate', collapse);
    };
  }, [setWorkspace]);
  useEffect(() => {
    document.documentElement.classList.toggle('assistant-expanded', assistantMode && assistantExpanded);
    return () => document.documentElement.classList.remove('assistant-expanded');
  }, [assistantMode, assistantExpanded]);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal })
      .then((response) => response.ok && response.json())
      .then((health) => { if (!controller.signal.aborted) setAgentCapabilities(health || null); })
      .catch(() => {});
    return () => controller.abort();
  }, [account]);
  useEffect(() => {
    const title = showAgent ? 'Hydroxide Agent' : 'Hydroxide Chat';
    document.title = visibleChatTitle ? `${visibleChatTitle} · ${title}` : title;
  }, [visibleChatTitle, showAgent]);
  useEffect(() => {
    const id = linkedChatId.current;
    if (!id || assistantMode || !/^[A-Za-z0-9-]{1,64}$/.test(id) || !chats.some((chat) => chat.id === id)) return;
    linkedChatId.current = null;
    setWorkspace((current) => current.currentChatId === id ? current : { ...current, currentChatId: id });
    try {
      history.replaceState(null, '', window.location.pathname);
    } catch {
      // A blocked history update must not stop the chat from opening.
    }
  }, [chats, assistantMode]);
  useEffect(() => {
    if (!sidebarModal) return;
    const trigger = document.activeElement;
    const panel = sidebar.current;
    const focusable = () =>
      [...panel.querySelectorAll('button:not(:disabled), input, [href], [tabindex="0"]')].filter(
        (element) => element.getClientRects().length,
      );
    if (!panel.contains(trigger)) focusable()[0]?.focus({ preventScroll: true });
    const trap = (event) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented || document.querySelector('dialog[open], [data-radix-popper-content-wrapper]')) return;
        event.preventDefault();
        setSidebarOpen(false);
      }
      if (
        event.key === 'Tab' &&
        !document.querySelector('dialog[open], [data-radix-popper-content-wrapper]')
      ) {
        const elements = focusable();
        const first = elements[0],
          last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    panel.addEventListener('keydown', trap);
    return () => {
      panel.removeEventListener('keydown', trap);
      requestAnimationFrame(() => {
        if (trigger?.isConnected && trigger !== document.body && !panel.contains(trigger))
          trigger.focus();
        else sidebarTrigger.current?.focus();
      });
    };
  }, [sidebarModal]);
  useEffect(() => {
    if (model) return;
    const p = settings.providers.find(
      (p) =>
        p.enabled !== false &&
        p.models.some((m) => m.enabled !== false && inferModelKind(m) === 'chat'),
    );
    const next = p
      ? {
          providerId: p.id,
          modelId: p.models.find((m) => m.enabled !== false && inferModelKind(m) === 'chat').id,
        }
      : null;
    if (JSON.stringify(next) !== JSON.stringify(selectedModel))
      setWorkspace((w) => ({ ...w, selectedModel: next }));
  }, [settings.providers, model, selectedModel]);
  useLayoutEffect(() => {
    const element = composer.current;
    if (element) {
      element.style.height = 'auto';
      element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
    }
  }, [visibleDraft]);
  useLayoutEffect(() => {
    const start = composerStart.current;
    composerStart.current = null;
    const dock = composerDock.current;
    const shell = composerShell.current;
    if (!start || !motionEnabled || !dock || !shell) return;
    if (showAgent ? !start.agent || !hasConversation : start.agent || start.chatId !== currentChatId) return;

    // The dock already occupies its chat position. Animate from the previous visual position.
    const offset = start.top - shell.getBoundingClientRect().top;
    const animation = dock.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
      {
        id: 'composer-slide',
        duration: 250,
        easing: getComputedStyle(dock).getPropertyValue('--ease-in-out').trim(),
      },
    );
    return () => animation.cancel();
  }, [currentChatId, hasConversation, motionEnabled, showAgent]);
  useEffect(() => {
    if (showAgent) return;
    if (
      activeChat &&
      nearBottom.current &&
      (!imageGeneration || generation) &&
      conversation.current
    ) {
      conversation.current.scrollTop = conversation.current.scrollHeight;
      setShowNewResponse(false);
    } else if (generation || imageGeneration) {
      setShowNewResponse(true);
    }
  }, [activeChat?.messages, status, imageGeneration, generation, showAgent]);
  useEffect(() => {
    if (!generation && !imageGeneration) setShowNewResponse(false);
  }, [generation, imageGeneration]);
  useEffect(() => {
    if (!generation) return;
    if (nearBottom.current) setShowNewResponse(false);
  }, [activeChat?.messages, generation, status]);
  useEffect(() => {
    nearBottom.current = true;
    if (conversation.current)
      conversation.current.scrollTop = visibleChatId ? conversation.current.scrollHeight : 0;
    if (visibleChatId && !composerBusy && !sidebarModal && !assistantCompact) main.current?.focus({ preventScroll: true });
  }, [visibleChatId, showAgent, assistantCompact]);
  useEffect(() => {
    const keydown = (event) => {
      if (assistantCompact || document.querySelector('dialog[open]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSidebarOpen(true);
        setSearching((s) => !s);
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        newChat();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [sidebarOverlay, showAgent, agent.working, assistantCompact]);
  function newChat() {
    if (showAgent) {
      if (agent.working) return;
      agent.selectSession(null);
    } else {
      voice.cancel();
      resetImageDraft();
      setWorkspace((w) => ({ ...w, currentChatId: null }));
      setDraft('');
      setWebEnabled(null);
    }
    setSearch('');
    if (sidebarOverlay) setSidebarOpen(false);
    requestAnimationFrame(() => composer.current?.focus());
  }
  function resetImageDraft() {
    imageTask.current = null;
    setImageDraft([]);
    setImageTaskStatus('');
    setImageFeedback('');
  }
  async function attachImages(files) {
    if (showAgent || composerBusy || imageTask.current || !files.length) return;
    const remaining = MAX_CHAT_IMAGES_PER_MESSAGE - imageDraft.length;
    if (!remaining) {
      setImageFeedback(`You can attach up to ${MAX_CHAT_IMAGES_PER_MESSAGE} images per message.`);
      return;
    }
    const task = {};
    imageTask.current = task;
    setImageTaskStatus('Preparing images…');
    setImageFeedback('');
    const prepared = [];
    let feedback = files.length > remaining
      ? `You can attach up to ${MAX_CHAT_IMAGES_PER_MESSAGE} images per message.`
      : '';
    try {
      for (const file of files.slice(0, remaining)) {
        if (imageTask.current !== task) return;
        try {
          prepared.push(await prepareChatImage(file));
        } catch (error) {
          feedback = error.message;
        }
      }
      if (imageTask.current === task) {
        setImageDraft((draft) => [...draft, ...prepared]);
        setImageFeedback(feedback);
      }
    } finally {
      if (imageTask.current === task) {
        imageTask.current = null;
        setImageTaskStatus('');
      }
    }
  }
  function patchMessage(chatId, messageId, patch) {
    setWorkspace((w) => ({
      ...w,
      chats: w.chats.map((c) =>
        c.id === chatId
          ? {
              ...c,
              updatedAt: Date.now(),
              messages: c.messages.map((m) =>
                m.id === messageId
                  ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) }
                  : m,
              ),
            }
          : c,
      ),
    }));
  }
  function patchImageRequest(chatId, messageId, patch) {
    patchMessage(chatId, messageId, (message) => ({
      imageRequest: { ...message.imageRequest, ...patch },
    }));
  }
  function addChatCosts(chatId, providerId, events, title) {
    setWorkspace((workspace) => ({
      ...workspace,
      chats: workspace.chats.map((chat) => {
        if (chat.id !== chatId) return chat;
        const costs = events.reduce(
          (entries, event) => recordChatCost(entries, providerId, event),
          chat.costs || [],
        );
        return {
          ...chat,
          costs,
          title: !chat.manualTitle && typeof title === 'string' && title.trim()
            ? title.trim()
            : chat.title,
        };
      }),
    }));
  }
  function captureComposerPosition(chatId) {
    if (!activeChat && motionEnabled && composerShell.current) {
      composerStart.current = { chatId, top: composerShell.current.getBoundingClientRect().top };
    }
  }
  async function generateImage(chatId, messageId) {
    if (imageJobs.current.current.has(chatId) || remoteJob(chatId, 'image') || importLock.current) return;
    const current = latestWorkspace.current;
    const message = current.chats
      .find((chat) => chat.id === chatId)
      ?.messages.find((message) => message.id === messageId);
    const request = message?.imageRequest;
    if (!request) return;
    const provider = current.settings.providers.find(
      (provider) =>
        provider.id === request.modelSelection?.providerId && provider.enabled !== false,
    );
    const imageModel = provider?.models.find(
      (model) =>
        model.id === request.modelSelection?.modelId &&
        model.enabled !== false &&
        inferModelKind(model) === 'image',
    );
    if (!imageModel) {
      notify('Choose an enabled image model before generating.');
      return;
    }
    if (!request.prompt.trim()) {
      notify('Describe the image you would like to create.');
      return;
    }
    const requestController = imageJobs.start(chatId, messageId, 'Preparing your image…');
    if (!requestController) return;
    nearBottom.current = false;
    patchImageRequest(chatId, messageId, {
      status: 'generating',
      statusMessage: 'Preparing your image…',
      error: '',
    });
    let reader;
    try {
      if (account) await cloud.flush();
      const response = await connectionFetch('/api/images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: requestController.signal,
        body: JSON.stringify({
          ...requestProvider(provider),
          model: imageModel.id,
          prompt: request.prompt,
          aspectRatio: request.aspectRatio,
          ...(account && cloud.live.preferences.generation && { activity: { chatId, messageId } }),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Image request failed (${response.status}).`);
      }
      if (!response.body) throw new Error('This browser could not read the image response.');
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let complete = false;
      const generated = [];
      const event = (line) => {
        if (!line.trim()) return;
        const data = JSON.parse(line);
        if (data.type === 'status')
          patchImageRequest(chatId, messageId, { statusMessage: data.message });
        if (data.type === 'cost') addChatCosts(chatId, provider.id, [data]);
        if (data.type === 'image' && data.image)
          generated.push({
            ...data.image,
            model: imageModel.name || imageModel.id,
            prompt: request.prompt,
            aspectRatio: request.aspectRatio,
          });
        if (data.type === 'error') throw new Error(data.message);
        if (data.type === 'done') complete = true;
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          event(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) event(buffer);
      if (!complete || !generated.length)
        throw new Error('No complete image was received. You can try again.');
      if (requestController.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      const saved = await images.saveImages(generated);
      if (requestController.signal.aborted) {
        await images.deleteImages(saved.map((image) => image.id)).catch(() => {});
        throw new DOMException('Stopped', 'AbortError');
      }
      patchImageRequest(chatId, messageId, {
        status: 'completed',
        statusMessage: '',
        error: '',
        images: saved,
      });
      if (saved.storageWarning) notify(saved.storageWarning);
      const otherChats = current.chats.map((chat) => ({
        ...chat,
        messages: chat.messages.filter((item) => item.id !== messageId || chat.id !== chatId),
      }));
      const keep = new Set(imageIds(otherChats));
      images.deleteImages(
        (request.images || []).map((image) => image.id).filter((id) => !keep.has(id)),
      ).catch(() => {});
    } catch (error) {
      patchImageRequest(chatId, messageId, {
        status: requestController.signal.aborted ? 'stopped' : 'error',
        statusMessage: '',
        error: requestController.signal.aborted
          ? ''
          : error.message || 'Image generation failed. Please try again.',
      });
    } finally {
      reader?.cancel().catch(() => {});
      requestController.abort();
      imageJobs.finish(chatId, messageId);
    }
  }
  async function runChat(chatId, history, assistant, freshImages) {
    const requestController = chatJobs.start(chatId, assistant.id, 'Thinking…');
    if (!requestController) return;
    setCompletionStatus('');
    nearBottom.current = true;
    let complete = false;
    let reader;
    try {
      if (account) await cloud.flush();
      const attachedImages = await loadConversationImages(history, images.getImage, freshImages);
      const response = await connectionFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: requestController.signal,
        body: JSON.stringify({
          ...requestProvider(selectedProvider),
          model: model.id,
          messages: conversationMessages(history, attachedImages),
          imagesEnabled: settings.imageRequests !== false,
          systemPromptMode: settings.systemPromptMode,
          ...(!['default', 'off'].includes(settings.systemPromptMode) && { systemPrompt: settings.systemPrompt }),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(settings.temperatureEnabled !== false && { temperature: settings.temperature }),
          ...(account && cloud.live.preferences.generation && { activity: { chatId, messageId: assistant.id } }),
          web: {
            enabled: webEnabled,
            provider: searchProvider,
            ...(!account && { apiKey: settings[searchProvider].apiKey }),
          },
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Request failed (${response.status}).`);
      }
      if (!response.body) throw new Error('This browser could not read the response stream.');
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const event = (line) => {
        if (!line.trim()) return;
        const data = JSON.parse(line);
        if (data.type === 'delta') {
          chatJobs.status(chatId, assistant.id, 'Generating');
          patchMessage(chatId, assistant.id, (m) => ({ content: m.content + data.text }));
        }
        if (data.type === 'reasoning')
          patchMessage(chatId, assistant.id, (m) => ({
            reasoning: (m.reasoning || '') + data.text,
          }));
        if (data.type === 'status') chatJobs.status(chatId, assistant.id, data.message);
        if (data.type === 'cost') addChatCosts(chatId, selectedProvider.id, [data]);
        if (data.type === 'sources') patchMessage(chatId, assistant.id, { sources: data.sources });
        if (data.type === 'image_request')
          patchMessage(chatId, assistant.id, {
            imageRequest: normalizeImageRequest({
              ...data.request,
              status: 'ready',
              modelSelection: null,
              images: [],
            }),
          });
        if (data.type === 'error') throw new Error(data.message);
        if (data.type === 'done') complete = true;
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          event(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) event(buffer);
      if (!complete)
        throw new Error('The connection ended before the response finished. You can try again.');
      if (latestWorkspace.current.currentChatId === chatId) setCompletionStatus('Response ready.');
      if (settings.autoRename && history.filter((m) => m.role === 'user').length === 1) {
        connectionFetch('/api/title', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...requestProvider(selectedProvider),
            model: model.id,
            messages: conversationMessages(history),
            systemPromptMode: settings.systemPromptMode,
          }),
        })
          .then((r) => r.json())
          .then(({ title, costs }) => addChatCosts(
            chatId,
            selectedProvider.id,
            Array.isArray(costs) ? costs : [],
            title,
          ))
          .catch(() => {});
      }
    } catch (error) {
      if (requestController.signal.aborted) {
        if (latestWorkspace.current.chats.some((chat) => chat.id === chatId)) {
          patchMessage(chatId, assistant.id, { interrupted: true });
          if (latestWorkspace.current.currentChatId === chatId)
            setCompletionStatus('Generation stopped. Your partial response is saved.');
        }
      } else {
        patchMessage(chatId, assistant.id, {
          error: error.message || 'Something went wrong. Please try again.',
        });
        if (latestWorkspace.current.currentChatId === chatId)
          setCompletionStatus('The response could not finish. Use Try again to retry.');
      }
    } finally {
      reader?.cancel().catch(() => {});
      requestController.abort();
      patchMessage(chatId, assistant.id, { pending: false });
      chatJobs.finish(chatId, assistant.id);
      if (latestWorkspace.current.currentChatId === chatId && !document.querySelector('dialog[open]'))
        composer.current?.focus();
    }
  }
  function expandAssistant() {
    if (assistantChat.current) {
      setWorkspace((current) => current.currentChatId === assistantChat.current
        ? current
        : { ...current, currentChatId: assistantChat.current });
    }
    if (!assistantExpanded) {
      try {
        history.pushState({ hydroxideAssistant: true }, '', window.location.href);
      } catch {
        // A blocked history update must not stop the expansion.
      }
    }
    setAssistantExpanded(true);
    window.hydroxideAssistant?.open?.();
  }
  function regenerateAssistant() {
    const chat = assistantChat.current
      ? latestWorkspace.current.chats.find((item) => item.id === assistantChat.current)
      : null;
    if (!chat || !model) return;
    if (chatJobs.current.current.has(chat.id) || remoteJob(chat.id, 'chat')) return;
    const lastUser = chat.messages.findLastIndex((message) => message.role === 'user');
    if (lastUser < 0) return;
    const history = chat.messages.slice(0, lastUser + 1);
    const assistant = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      model: model.name,
      icon: model.icon || selectedProvider.icon,
      pending: true,
    };
    freshMessages.current.add(assistant.id);
    setWorkspace((workspace) => ({
      ...workspace,
      chats: workspace.chats.map((item) => item.id === chat.id
        ? { ...item, messages: [...history, assistant], updatedAt: Date.now() }
        : item),
    }));
    runChat(chat.id, history, assistant);
  }
  function stopAssistant() {
    if (assistantChat.current)
      chatJobs.current.current.get(assistantChat.current)?.controller.abort();
  }
  function sendAssistant(content) {
    const text = content?.trim();
    if (!text) throw new Error('Say or type a question first.');
    if (!model) throw new Error('Add a chat model in Hydroxide before using the assistant.');
    const before = latestWorkspace.current;
    const existing = assistantChat.current ? before.chats.find((chat) => chat.id === assistantChat.current) : null;
    const chatId = existing?.id || crypto.randomUUID();
    if (chatJobs.current.current.has(chatId))
      throw new Error('Wait for the current answer to finish.');
    const user = { id: crypto.randomUUID(), role: 'user', content: text };
    const assistant = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      model: model.name,
      icon: model.icon || selectedProvider.icon,
      pending: true,
    };
    const conversation = [...(existing?.messages || [])];
    // A failed or stopped reply with no text must not become an empty model turn.
    while (conversation.length && conversation[conversation.length - 1].role === 'assistant'
      && !conversation[conversation.length - 1].content?.trim()) conversation.pop();
    const history = [...conversation, user];
    const title = existing?.title || localTitle(text);
    freshMessages.current.add(user.id).add(assistant.id);
    assistantChat.current = chatId;
    setAssistantChatId(chatId);
    setWorkspace((w) => ({
      ...w,
      chats: existing
        ? w.chats.map((chat) => chat.id === chatId
          ? { ...chat, messages: [...conversation, user, assistant], updatedAt: Date.now() }
          : chat)
        : [{ id: chatId, title, createdAt: Date.now(), updatedAt: Date.now(), messages: [user, assistant] }, ...w.chats],
    }));
    window.hydroxideAssistant?.chat?.(chatId, title);
    runChat(chatId, history, assistant, []);
  }
  async function send(event, content = latestWorkspace.current.draft) {
    event?.preventDefault();
    if (generation || chatJobs.current.current.has(currentChatId) || imageTask.current || importLock.current) return;
    if (!content?.trim() && !imageDraft.length) {
      notify('Write a message to start the conversation.');
      composer.current?.focus();
      return;
    }
    if (!model) {
      showSettings();
      notify('Connect a provider and enable a model to start chatting.');
      return;
    }
    setImageFeedback('');
    if (imageDraft.length) {
      const task = {};
      imageTask.current = task;
      setImageTaskStatus('Saving attachments…');
      try {
        await images.putImages(imageDraft);
        if (imageTask.current !== task || latestWorkspace.current.currentChatId !== currentChatId) {
          await images.deleteImages(imageDraft.map((image) => image.id)).catch(() => {});
          return;
        }
      } catch (error) {
        if (imageTask.current === task)
          setImageFeedback(error.message || 'Could not save the attached images.');
        return;
      } finally {
        if (imageTask.current === task) {
          imageTask.current = null;
          setImageTaskStatus('');
        }
      }
    }
    const user = {
      id: crypto.randomUUID(),
      role: 'user',
      content: content?.trim() || '',
      ...(imageDraft.length && { attachments: imageDraft.map(({ id, name }) => ({ id, name })) }),
    };
    const assistant = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      model: model.name,
      icon: model.icon || selectedProvider.icon,
      pending: true,
    };
    const chatId = activeChat?.id || crypto.randomUUID();
    captureComposerPosition(chatId);
    freshMessages.current.add(user.id).add(assistant.id);
    const chat = latestWorkspace.current.chats.find((entry) => entry.id === chatId);
    const history = [...(chat?.messages || []), user];
    setWorkspace((w) => ({
      ...w,
      currentChatId: chatId,
      chats: chat
        ? w.chats.map((c) =>
            c.id === chatId
              ? { ...c, messages: [...history, assistant], updatedAt: Date.now() }
              : c,
          )
        : [
            {
              id: chatId,
              title: localTitle(user.content || user.attachments?.[0].name || ''),
              createdAt: Date.now(),
              updatedAt: Date.now(),
              messages: [user, assistant],
            },
            ...w.chats,
          ],
    }));
    setDraft('');
    setImageDraft([]);
    runChat(chatId, history, assistant, imageDraft);
  }
  function regenerate() {
    if (generation || !activeChat || chatJobs.current.current.has(activeChat.id) || imageTask.current || importLock.current) return;
    if (!model) {
      showSettings();
      return;
    }
    const lastUser = activeChat.messages.findLastIndex((m) => m.role === 'user');
    if (lastUser < 0) return;
    const history = activeChat.messages.slice(0, lastUser + 1);
    const assistant = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      model: model.name,
      icon: model.icon || selectedProvider.icon,
      pending: true,
    };
    freshMessages.current.add(assistant.id);
    setWorkspace((w) => ({
      ...w,
      chats: w.chats.map((c) =>
        c.id === activeChat.id ? { ...c, messages: [...history, assistant] } : c,
      ),
    }));
    runChat(activeChat.id, history, assistant);
  }
  async function exportBackup(category = 'all') {
    try {
      let current = latestWorkspace.current;
      let credentials;
      if (account && ['all', 'providers'].includes(category)) {
        ({ workspace: current, credentials } = await cloud.exportCredentials(category));
      } else if (account) {
        current = (await cloud.flush()).workspace;
      }
      const media =
        category === 'providers' || category === 'preferences'
          ? []
          : await images.exportImages(current.chats);
      const options = { includeCredentials: !account };
      let content =
        category === 'all'
          ? serializeBackup(current, media, options)
          : serializeCategoryBackup(current, category, media, options);
      if (credentials) content = JSON.stringify({ ...JSON.parse(content), credentials }, null, 2);
      download(
        content,
        `hydroxide-${category}-backup-${new Date().toISOString().slice(0, 10)}.json`,
      );
      notify(
        credentials ? 'Backup exported with encrypted credentials.' : 'Backup exported.',
      );
    } catch (error) {
      notify(error.message || 'Could not export this workspace.');
    }
  }
  async function importBackup(file) {
    if (chatJobs.current.current.size || imageJobs.current.current.size || imageTask.current || importLock.current) {
      notify('Stop your running tasks before importing a workspace.');
      return;
    }
    importLock.current = true;
    setImportingWorkspace(true);
    try {
      if (file.size > 250 * 1024 * 1024)
        throw new Error('This backup is too large. Maximum size is 250 MB.');
      const data = JSON.parse(await file.text());
      if (!account && data?.credentials)
        throw new Error('Restore encrypted credentials on the Hydroxide server and account that exported them.');
      const category = data?.category ?? 'all';
      const before = account ? await cloud.flush() : null;
      const current = before?.workspace || latestWorkspace.current;
      const scoped = category === 'all' ? null : validateCategoryBackup(data, current);
      const next = scoped?.workspace || validateWorkspace(data);
      const media =
        category === 'all' || category === 'chats'
          ? validateImageBackup(data.media, next.chats)
          : [];
      const replacesSearchKey = WEB_PROVIDERS.some(({ id }) => {
        const currentKey = current.settings[id]?.apiKey;
        return current.settings[id]?.hasApiKey || (currentKey && currentKey !== next.settings[id]?.apiKey);
      });
      if (current.chats.length || current.settings.providers.length || replacesSearchKey || current.settings.voice?.format) {
        const confirmation =
          category === 'all'
            ? `Replace this workspace with ${next.chats.length} chats and ${next.settings.providers.length} providers from the backup? Export your current workspace first if you want to keep it.`
            : category === 'providers'
              ? 'Replace providers and any included API keys with the values in this backup?'
              : `Replace the ${category} in this workspace with the backup?`;
        if (!await confirmAction({
          title: 'Replace workspace data?',
          description: confirmation,
          action: 'Replace data',
        })) return;
      }
      const imported = media.map((image) => ({ ...image, id: crypto.randomUUID() }));
      const remap = new Map(media.map((image, index) => [image.id, imported[index].id]));
      if (category === 'all' || category === 'chats')
        for (const chat of next.chats)
          for (const message of chat.messages)
            if (message.imageRequest)
              message.imageRequest.images = message.imageRequest.images.map((image) => ({
                ...image,
                id: remap.get(image.id) || image.id,
              }));
      const legacyBackup = data.credentials?.version === 1;
      const password = legacyBackup ? await askBackupPassword() : undefined;
      if (legacyBackup && !password) return;
      try {
        await images.putImages(imported);
        if (account) await cloud.restoreWorkspace(next, before, { category, password, credentials: data.credentials });
        else {
          saveWorkspace(next);
          setWorkspace(next);
        }
      } catch (error) {
        await images.deleteImages(imported.map((image) => image.id)).catch(() => {});
        throw error;
      }
      notify(
        category === 'all'
          ? `Imported ${next.chats.length} conversations and all settings.`
          : `Imported ${category}. Other workspace data was preserved.`,
      );
      if (category === 'all' || category === 'chats') {
        const oldIds = new Set(imageIds(current.chats));
        const newIds = new Set(imageIds(next.chats));
        images.deleteImages([...oldIds].filter((id) => !newIds.has(id))).catch(() => {});
      }
    } catch (error) {
      notify(
        error instanceof SyntaxError
          ? 'This file is not valid JSON. Choose a Hydroxide backup.'
          : error.message,
      );
    } finally {
      importLock.current = false;
      setImportingWorkspace(false);
    }
  }
  async function deleteChat(chat) {
    if (chatJobs.jobs.has(chat.id) || imageJobs.jobs.has(chat.id) ||
        remoteJob(chat.id, 'chat') || remoteJob(chat.id, 'image')) {
      notify('Stop this response before deleting the conversation.');
      return;
    }
    if (!await confirmAction({
      title: 'Delete conversation?',
      description: `“${chat.title}” will be removed from ${account ? 'your account' : 'this device'}.`,
      action: 'Delete conversation',
    })) return;
    setWorkspace((w) => ({
      ...w,
      chats: w.chats.filter((c) => c.id !== chat.id),
      currentChatId: w.currentChatId === chat.id ? null : w.currentChatId,
    }));
    const keep = new Set(imageIds(latestWorkspace.current.chats));
    images.deleteImages(imageIds([chat]).filter((id) => !keep.has(id))).catch(() => {});
    notify('Conversation deleted.');
  }
  async function deleteAllChats() {
    if (importLock.current || !latestWorkspace.current.chats.length) return;
    if (!await confirmAction({
      title: 'Delete all chats?',
      description: `All chats and their images will be removed from ${account ? 'your account' : 'this browser'}.`,
      action: 'Delete all chats',
    })) return;

    const current = latestWorkspace.current;
    const next = { ...current, chats: [], currentChatId: null, draft: '', webEnabled: null };
    try {
      if (!account) saveWorkspace(next);
    } catch {
      notify('Could not delete chats because browser storage is unavailable.');
      return;
    }

    chatJobs.abortAll();
    imageJobs.abortAll();
    resetImageDraft();
    setWorkspace(next);
    setSearch('');
    setRename(null);
    setCompletionStatus('');
    notify('All chats deleted.');
    images.deleteImages(imageIds(current.chats)).catch(() => {
      notify('All chats were deleted, but some images could not be removed from browser storage.');
    });
  }
  const filteredChats = [...chats]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((c) =>
      `${c.title} ${c.messages.map((m) => [m.content, m.imageRequest?.prompt || ''].join(' ')).join(' ')}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    );
  const conversations = showAgent
    ? agent.sessions.filter((item) => item.title.toLowerCase().includes(search.toLowerCase()))
    : filteredChats;
  const conversationCount = showAgent ? agent.sessions.length : chats.length;

  return (
    <div
      ref={appSurface}
      className={`app ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'} ${sidebarOverlay ? 'sidebar-overlay' : ''} ${settings.effects === false ? 'effects-off' : ''} ${!motionEnabled ? 'effects-paused' : ''} ${assistantPanelVisible ? 'assistant-active' : ''}`}
      onPointerDownCapture={(event) => playInteraction(event, motionEnabled)}
    >
      <a
        className="skip-link"
        href="#workspace-content"
        inert={sidebarModal || undefined}
        onClick={() => main.current?.focus()}
      >
        Skip to content
      </a>
      <aside
        ref={sidebar}
        className="sidebar"
        aria-label={showAgent ? 'Agent history' : 'Chat history'}
        inert={!sidebarOpen || undefined}
        role={sidebarModal ? 'dialog' : undefined}
        aria-modal={sidebarModal || undefined}
      >
        <div className="sidebar-brand">
          <button onClick={newChat} className="brand" aria-label="Hydroxide home">
            <span className="brand-mark sidebar-mark" aria-hidden="true" />
            <span>
              hydroxide{!agentEnabled && <span className="brand-chat">chat</span>}
            </span>
          </button>
          {agentEnabled && <WorkspaceMode value={mode} onChange={switchMode} />}
          <button
            className="icon-button collapse-sidebar"
            onClick={() => setSidebarOpen(false)}
            aria-label={sidebarOverlay ? 'Close sidebar' : 'Collapse sidebar'}
          >
            {sidebarOverlay ? <X size={20} /> : <SidebarSimple size={19} />}
          </button>
        </div>
        <button className="new-chat" onClick={newChat} disabled={showAgent && agent.working}>
          <Plus size={18} />
          <span>New conversation</span>
          <kbd>{modifierKey} Shift O</kbd>
        </button>
        <button
          className="search-chats"
          aria-expanded={searching}
          onClick={() => setSearching((v) => !v)}
        >
          <MagnifyingGlass size={17} />
          <span>Search conversations</span>
          <kbd>{modifierKey} K</kbd>
        </button>
        {searching && (
          <div className="sidebar-search">
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your chats…"
              aria-label="Search conversations"
            />
            <button
              className="icon-button"
              onClick={() => {
                setSearching(false);
                setSearch('');
              }}
              aria-label="Close search"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="history-label">
          Your conversations <span>{conversationCount || ''}</span>
        </div>
        <nav className="chat-list" aria-label="Saved conversations">
          {conversations.map((chat, index) => (
            <div
              key={chat.id}
              className={`chat-row ${chat.id === visibleChatId ? 'active' : ''}`}
              style={{ '--row-index': Math.min(index, 5) }}
            >
              <button
                className="chat-link"
                aria-current={chat.id === visibleChatId ? 'page' : undefined}
                title={chat.title}
                disabled={showAgent && agent.working}
                onClick={() => {
                  if (showAgent) agent.selectSession(chat.id);
                  else {
                    setWorkspace((w) => ({ ...w, currentChatId: chat.id }));
                    setDraft('');
                  }
                  if (sidebarOverlay) setSidebarOpen(false);
                }}
              >
                <ChatCircle size={17} />
                <span>{chat.title}</span>
                {(showAgent
                  ? chat.busy || (agent.busy && chat.id === visibleChatId)
                  : chatJobs.jobs.has(chat.id) || imageJobs.jobs.has(chat.id) ||
                    remoteJob(chat.id, 'chat') || remoteJob(chat.id, 'image')) && (
                  <span className="chat-working" role="img" aria-label="Generating" />
                )}
              </button>
              <DropdownMenu.Root
                open={chatMenuId === chat.id}
                onOpenChange={(open) => {
                  if (open) setChatMenuId(chat.id);
                  else setChatMenuId((id) => id === chat.id ? null : id);
                }}
              >
                <DropdownMenu.Trigger
                  className="chat-menu-trigger icon-button"
                  aria-label={`Options for ${chat.title}`}
                  onPointerDown={(event) => {
                    // Wait for a completed tap so a swipe across the trigger can dismiss the sidebar.
                    if (touchLayout && sidebarModal && event.button === 0 && !event.ctrlKey)
                      event.preventDefault();
                  }}
                  onClick={(event) => {
                    if (touchLayout && sidebarModal && !event.ctrlKey)
                      setChatMenuId((id) => id === chat.id ? null : chat.id);
                  }}
                >
                  <DotsThree size={20} />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="context-menu" sideOffset={4} align="start">
                    <DropdownMenu.Item
                      onSelect={() => setRename({ id: chat.id, title: chat.title, agent: showAgent })}
                    >
                      <PencilSimple size={16} />
                      Rename
                    </DropdownMenu.Item>
                    {!showAgent && <DropdownMenu.Item
                      onSelect={() =>
                        download(
                          conversationMarkdown(chat),
                          `${chat.title.replace(/[^a-z0-9 -]/gi, '').slice(0, 50) || 'conversation'}.md`,
                          'text/markdown',
                        )
                      }
                    >
                      <DownloadSimple size={16} />
                      Export conversation
                    </DropdownMenu.Item>}
                    <DropdownMenu.Separator />
                    <DropdownMenu.Item className="danger" onSelect={() => showAgent ? agent.deleteSession(chat) : deleteChat(chat)}>
                      <Trash size={16} />
                      Delete
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          ))}
          {!conversations.length && (
            <div className="history-empty">
              <ChatCircle size={25} weight="thin" />
              <p role={showAgent && agent.loading ? 'status' : undefined}>
                {showAgent && agent.loading ? 'Opening workspace…' : search ? 'No conversations found.' : 'No conversations yet.'}
              </p>
            </div>
          )}
        </nav>
        {!settings.providers.some((p) => p.models.some((m) => m.enabled)) && (
          <button className="connect-card" onClick={() => showSettings()}>
            <span className="connect-link">
              Connect a provider <ArrowRight size={14} />
            </span>
          </button>
        )}
        <div className="sidebar-bottom">
          <button className="sidebar-settings" onClick={() => showSettings()}>
            <GearSix size={18} />
            <span>Settings & connections</span>
            <CaretRight size={14} />
          </button>
          {showAgent ? <AgentProjectMenu agent={agent} /> : <div className="workspace-profile">
            <span className="profile-avatar" aria-hidden="true">{account ? account.username[0].toUpperCase() : 'Y'}</span>
            <span>
              <strong>{account?.username ?? 'Your workspace'}</strong>
              <small>{account ? 'Saved to your account' : 'Stored on this device'}</small>
            </span>
            <ShieldCheck size={16} />
          </div>}
        </div>
      </aside>

      <main
        ref={main}
        id="workspace-content"
        tabIndex={-1}
        aria-label={visibleChatTitle}
        className={`main-workspace ${hasConversation ? '' : 'is-empty'}`}
        inert={sidebarModal || undefined}
      >
        {showAgent && motionEnabled && !sidebarModal && (
          <>
            <AgentDotField launch={agentLaunch} active={agentRunning} waiting={agentWaiting} />
            <AgentLaunch launch={agentLaunch} />
          </>
        )}
        {!showAgent && activeChat && generation?.chatId === activeChat.id && settings.effects !== false && (
          <div className="workspace-flow flow-active" aria-hidden="true">
            <FlowField active />
          </div>
        )}
        <header className="topbar">
          <div className="topbar-left">
            {!sidebarOpen && (
              <button
                ref={sidebarTrigger}
                className="icon-button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
              >
                <SidebarSimple size={20} />
              </button>
            )}
            <ModelPicker
              providers={settings.providers}
              selected={showAgent ? agent.model && { modelId: agent.model.id, providerId: agent.model.provider.id } : selectedModel}
              onSelect={(value) => {
                if (showAgent) return agent.selectModel(value);
                cloud?.live.selectModel(value);
                setWorkspace((w) => ({ ...w, selectedModel: value }));
              }}
              onSettings={() => showSettings()}
              disabled={composerBusy}
            />
          </div>
          <div className="topbar-right">
            {showAgent ? agent.route && (
              <button className="icon-button" type="button" onClick={() => agent.setDialog('changes')}
                aria-label="View session changes" title="View session changes"><GitDiff size={19} /></button>
            ) : activeChat && <ChatCosts costs={activeChat.costs} provider={selectedProvider} />}
            {compact && (
              <button
                className="icon-button"
                onClick={newChat}
                title="New conversation"
                aria-label="New conversation"
              >
                <PencilSimple size={19} />
              </button>
            )}
          </div>
        </header>
        <div
          ref={conversation}
          className={`conversation-scroll${showAgent ? ' agent-conversation' : ''}`}
          hidden={!hasConversation}
          onScroll={(e) => {
            const el = e.currentTarget;
            nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 130;
          }}
        >
          {showAgent ? hasConversation && (
            <div className="conversation-content chat-enter"><AgentTranscript agent={agent} effects={motionEnabled} onToast={notify} /></div>
          ) : activeChat && (
            <>
              <button
                className="new-response-button"
                type="button"
                hidden={!showNewResponse}
                onClick={() => {
                  nearBottom.current = true;
                  setShowNewResponse(false);
                  conversation.current?.scrollTo({
                    top: conversation.current.scrollHeight,
                    behavior: motionEnabled ? 'smooth' : 'auto',
                  });
                }}
              >
                <ArrowDown size={15} aria-hidden="true" />
                New response below
              </button>
              <div className="conversation-content chat-enter" key={activeChat.id}>
                {activeChat.messages.map((message, i) => (
                  <Message
                    key={message.id}
                    message={message}
                    animate={freshMessages.current.has(message.id)}
                    onArrived={() => freshMessages.current.delete(message.id)}
                    effects={motionEnabled}
                    streaming={generation?.messageId === message.id}
                    status={status}
                    isLast={i === activeChat.messages.length - 1}
                    onRetry={regenerate}
                    onToast={notify}
                    readImage={images.getImage}
                  >
                    {message.imageRequest && (
                      <Suspense
                        fallback={<p className="image-card-loading">Opening the image studio…</p>}
                      >
                        <ImageGenerationCard
                          request={
                            !localImageGeneration && imageGeneration?.messageId === message.id
                              ? { ...message.imageRequest, status: 'generating', statusMessage: imageGeneration.status }
                              : message.imageRequest.status === 'generating' &&
                                  localImageGeneration?.messageId !== message.id
                                ? { ...message.imageRequest, status: 'ready', statusMessage: '' }
                                : message.imageRequest
                          }
                          providers={settings.providers}
                          readImage={images.getImage}
                          onChange={(patch) => patchImageRequest(activeChat.id, message.id, patch)}
                          onGenerate={() => generateImage(activeChat.id, message.id)}
                          onStop={localImageGeneration?.messageId === message.id
                            ? () => localImageGeneration.controller.abort()
                            : undefined}
                          onSettings={() => showSettings('providers')}
                          effects={settings.effects !== false}
                          isChatStreaming={generation?.messageId === message.id}
                          disabled={
                            Boolean(generation) ||
                            importingWorkspace ||
                            Boolean(imageGeneration && imageGeneration.messageId !== message.id)
                          }
                        />
                      </Suspense>
                    )}
                  </Message>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="composer-dock" ref={composerDock}>
          {!hasConversation && (
            <div className="welcome-brand">
              <span className="brand-mark welcome-mark" aria-hidden="true" />
              <h1 aria-label={`hydroxide ${mode}`}>
                hydroxide{' '}{agentEnabled ? <WorkspaceMode value={mode} onChange={switchMode} wordmark /> : 'chat'}
              </h1>
            </div>
          )}
          {showFullAccessWarning && (
            <div className="agent-access-warning" id="agent-access-warning" role="note">
              <Warning size={24} />
              <div>
                <strong>Full Access</strong>
                <span>Outside a workspace, the agent can run commands and change files anywhere your account has access.</span>
              </div>
              {agent.canAddWorkspace && <button type="button" className="secondary-button" onClick={() => agent.setDialog('project')}>Open a workspace</button>}
            </div>
          )}
          {showAgent && <AgentConnectionNotice connection={agentDevices} onManage={() => showSettings('agent')} />}
          {showAgent && account && agentDevices.ready && !agent.ready && !agent.allowFullAccess && (
            <div className="agent-remote-note">
              <span>Open a workspace on the selected computer to start a task.</span>
              {agent.canAddWorkspace && <button type="button" className="secondary-button" onClick={() => agent.setDialog('project')}>Open a workspace</button>}
            </div>
          )}
          {showAgent && agent.queue.length > 0 && (
            <ol className="agent-queue" aria-label="Queued messages">
              {agent.queue.map((item, index) => (
                <li key={item.id}>
                  <span className="agent-queue-order" aria-hidden="true">{index + 1}</span>
                  <span className="agent-queue-text" title={item.prompt.slice(0, 300)}>{item.prompt}</span>
                  <button type="button" className="icon-button" aria-label="Remove queued message"
                    title="Remove queued message" disabled={agent.working}
                    onClick={() => agent.removeQueued(item.id)}><X size={13} /></button>
                </li>
              ))}
            </ol>
          )}
          <div
            ref={composerShell}
            className={`composer-shell ${(showAgent ? agentRunning : generation) ? 'is-generating' : ''} ${visibleDraft ? 'has-draft' : ''}`}
          >
            <form className="composer" onSubmit={submitComposer} onKeyDown={(event) => {
              if (!showAgent && event.key === 'Escape' && voice.active.current) {
                event.preventDefault();
                voice.cancel();
              }
            }}>
              {!showAgent && <VoiceCapture voice={voice} />}
              {!showAgent && (
                <>
                  <input
                    ref={imagePicker}
                    type="file"
                    accept="image/*"
                    multiple
                    aria-label="Choose images"
                    hidden
                    onChange={(event) => {
                      const input = event.currentTarget;
                      attachImages(Array.from(input.files)).finally(() => { input.value = ''; });
                    }}
                  />
                  {imageDraft.length > 0 && (
                    <ul className="composer-attachments" aria-label="Images attached to draft">
                      {imageDraft.map((image) => (
                        <li key={image.id}>
                          <img src={image.dataUrl} alt={image.name} title={image.name} />
                          <button
                            type="button"
                            aria-label={`Remove ${image.name}`}
                            title={`Remove ${image.name}`}
                            disabled={composerBusy}
                            onClick={() => {
                              setImageDraft((draft) => draft.filter(({ id }) => id !== image.id));
                              composer.current?.focus();
                            }}
                          >
                            <X size={13} weight="bold" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {imageTaskStatus && <p className="composer-attachment-status" role="status">{imageTaskStatus}</p>}
                  {imageFeedback && <p className="composer-attachment-error" role="alert">{imageFeedback}</p>}
                </>
              )}
              <textarea
                ref={composer}
                value={visibleDraft}
                onChange={(e) => (showAgent ? agent.setDraft : setDraft)(e.target.value)}
                onPaste={showAgent ? undefined : (event) => {
                  const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'));
                  if (!files.length) return;
                  if (!event.clipboardData.getData('text/plain')) event.preventDefault();
                  attachImages(files);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submitComposer();
                  }
                }}
                placeholder="Write a message"
                aria-label="Message"
                name="message"
                autoComplete="off"
                aria-describedby={showFullAccessWarning ? 'agent-access-warning composer-help' : 'composer-help'}
                rows={1}
                hidden={!showAgent && !visibleDraft && (voiceWaiting || voiceCaptured)}
                disabled={showAgent ? agent.working || !agent.ready : composerBusy}
                maxLength={showAgent ? 60000 : 100000}
              />
              <div className="composer-toolbar">
                <div className="composer-tools">
                  {!showAgent && (
                    <button
                      type="button"
                      className="web-button composer-attach"
                      aria-label="Attach images"
                      title="Attach images"
                      disabled={composerBusy}
                      onClick={() => imagePicker.current?.click()}
                    >
                      <Paperclip size={18} aria-hidden="true" />
                    </button>
                  )}
                  {showAgent && <ChoiceMenu className="web-button agent-approval-trigger" label="Approval mode"
                    icon={ShieldCheck} value={agent.mode} options={approvalOptions} onChange={agent.changeMode}
                    disabled={composerBusy} />}
                  <button
                    type="button"
                    className={`web-button ${webEnabled ? 'enabled' : ''}`}
                    aria-pressed={webEnabled}
                    title={`Allow the model to search and read pages with ${searchProviderName} when needed`}
                    onClick={() => {
                      if (webEnabled) {
                        setWebEnabled(false);
                      } else if (!settings[searchProvider].hasApiKey && !settings[searchProvider].apiKey.trim()) {
                        showSettings('web');
                        notify(`Add your ${searchProviderName} API key to enable web search.`);
                      } else setWebEnabled(true);
                    }}
                    disabled={composerBusy}
                  >
                    <Globe size={17} />
                    <span>Web search</span>
                    {webEnabled && <Check size={12} />}
                  </button>
                  {showAgent && account && <AgentDevicePicker connection={agentDevices} onManage={() => showSettings('agent')} />}
                  <span className="composer-tool-divider" />
                  {composerModel && (
                    <span className="composer-model-label">
                      <ModelIcon icon={composerModel.icon || (showAgent ? agent.model.provider.icon : selectedProvider.icon)} size={13} />
                      {composerModel.name}
                    </span>
                  )}
                </div>
                <div className="composer-actions">
                  {!showAgent && (
                    <button className="composer-mic" type="button"
                      data-active={voiceCaptured}
                      aria-label={micLabel}
                      title={micLabel}
                      disabled={composerBusy || voiceWaiting}
                      onClick={() => {
                        if (voiceCaptured) return finishVoice(false);
                        startComposerVoice();
                      }}>
                      {voice.phase === 'recording' ? <Stop size={17} weight="fill" /> : <Microphone size={21} />}
                    </button>
                  )}
                  {showAgent && agent.busy ? (
                    <>
                      <button
                        className="send-button steer-button"
                        type="button"
                        onClick={agent.steer}
                        disabled={!visibleDraft.trim() || agent.working}
                        title="Send steering guidance to the running task"
                        aria-label="Steer the running task"
                      >
                        <Lightning size={17} weight="fill" />
                      </button>
                      <button
                        className="send-button"
                        type="submit"
                        disabled={!visibleDraft.trim() || agent.working}
                        title="Queue this message"
                        aria-label="Queue message"
                      >
                        <ArrowUp size={21} weight="bold" />
                      </button>
                      <button
                        className="send-button stop-button"
                        type="button"
                        onClick={() => agent.runAction(agent.route + '/stop')}
                        disabled={agent.working}
                        aria-label="Stop generating"
                      >
                        <Stop size={16} weight="fill" />
                      </button>
                    </>
                  ) : (showAgent ? null : localGeneration) ? (
                    <button
                      className="send-button stop-button"
                      type="button"
                      onClick={() => localGeneration.controller.abort()}
                      aria-label="Stop generating"
                    >
                      <Stop size={16} weight="fill" />
                    </button>
                  ) : (
                    <button
                      className="send-button"
                      type="submit"
                      disabled={composerBusy || (!showAgent && voiceWaiting)}
                      aria-label={!showAgent && voiceCaptured ? 'Send voice message' : 'Send message'}
                    >
                      <ArrowUp size={21} weight="bold" />
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
          {showAgent && agent.error && <p className="agent-error" role="alert">{agent.error}</p>}
          <div className="composer-footnote" id="composer-help">
            <span role="status" aria-live="polite">
              {showAgent ? agentRunning ? <AgentActivity snapshot={agent.snapshot} /> : agent.classifierNeeded ? (
                <button type="button" className="agent-inline-action" onClick={() => showSettings('agent')}>Choose a separate classifier model</button>
              ) : null : generation ? status : imageGeneration ? imageGeneration.status :
                remoteCompletion?.status || (activeChat ? 'AI can make mistakes.' : null)}
            </span>
            <span className="keyboard-hint">
              <kbd>Enter</kbd> to send <span>/</span>
              <kbd>Shift Enter</kbd> for a new line
            </span>
          </div>
        </div>
      </main>
      {showAgent && <AgentDialogs agent={agent} />}
      {settingsTab && (
        <Suspense fallback={null}>
          <Settings
            settings={settings}
            compact={compact || Boolean(window.hydroxideNative)}
            agentEnabled={agentEnabled}
            agentControls={<>
              <AgentDevicesSettings connection={agentDevices} account={account} local={localAgent} onConnectAccount={onConnectAccount} />
              <AgentExtensionsSettings extensions={agentExtensions} />
            </>}
            classifier={classifier}
            onClassifierChange={(value) => {
              setClassifier(value);
              agentPreference('classifier', value);
            }}
            account={account?.username}
            cloudStatus={cloud?.status}
            live={cloud?.live}
            onSignOut={signOut}
            connectionFetch={connectionFetch}
            connection={agentDevices}
            onSaveCredential={account ? saveCredential : undefined}
            onAddCloudProvider={account ? addCloudProvider : undefined}
            onChange={updateSettings}
            onClose={() => setSettingsTab(null)}
            initialTab={settingsTab}
            onExport={exportBackup}
            onImport={() => setImportOpen(true)}
            onDeleteAllChats={deleteAllChats}
            canDeleteAllChats={chats.length > 0 && !importingWorkspace}
            notification={toast}
            onDismissNotification={() => setToast('')}
          />
        </Suspense>
      )}
      {BackupPassword && backupPassword && (
        <BackupPassword onClose={(value) => {
          const resolve = passwordRequest.current;
          passwordRequest.current = null;
          setBackupPassword(null);
          resolve?.(value);
        }} />
      )}
      {importOpen && <BackupImportDialog onClose={() => setImportOpen(false)} onFile={(file) => {
        setImportOpen(false);
        importBackup(file);
      }} />}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {toast}
      </div>
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {completionStatus}
      </div>
      {toast && !settingsTab && (
        <div className="toast">
          <span>{toast}</span>
          <button
            className="icon-button"
            onClick={() => setToast('')}
            aria-label="Dismiss notification"
          >
            <X size={15} />
          </button>
        </div>
      )}
      {rename && (
        <AppDialog title="Rename conversation" onClose={() => setRename(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const title = rename.title.trim();
              if (!title) return;
              if (rename.agent) {
                if (!await agent.renameSession(rename.id, title)) return;
              } else setWorkspace((w) => ({
                ...w,
                chats: w.chats.map((c) =>
                  c.id === rename.id ? { ...c, title, manualTitle: true } : c,
                ),
              }));
              setRename(null);
            }}
          >
            <input
              value={rename.title}
              onChange={(e) => setRename({ ...rename, title: e.target.value })}
              maxLength={100}
              aria-label="Conversation name"
              autoFocus
            />
            {rename.agent && agent.error && <p className="agent-error" role="alert">{agent.error}</p>}
            <div className="app-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setRename(null)}
              >
                Cancel
              </button>
              <button className="primary-button" disabled={!rename.title.trim() || (rename.agent && agent.working)}>
                Save name
              </button>
            </div>
          </form>
        </AppDialog>
      )}
      {confirmation && <ConfirmationDialog {...confirmation} onClose={(accepted) => {
        confirmationPending.current = false;
        setConfirmation(null);
        confirmation.resolve(accepted);
      }} />}
      {assistantPanelVisible && (
        <AssistantPanel
          chat={assistantChatData}
          busy={assistantBusy}
          streamingId={assistantStreamingId}
          status={assistantStatus}
          stoppable={Boolean(assistantJob?.controller)}
          hasModel={Boolean(model)}
          voiceReady={voiceReady(voiceConnection)}
          providers={settings.providers}
          selectedModel={selectedModel}
          onSelectModel={(value) => {
            cloud?.live.selectModel(value);
            setWorkspace((w) => ({ ...w, selectedModel: value }));
          }}
          onOpenSettings={() => showSettings('providers')}
          onExpand={expandAssistant}
          onRegenerate={regenerateAssistant}
          onStop={stopAssistant}
          onTranscribe={transcribeClip}
          onSend={sendAssistant}
        />
      )}
    </div>
  );
}
