import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowSquareOut,
  ArrowUp,
  Check,
  CheckCircle,
  Database,
  Eye,
  EyeSlash,
  Globe,
  Info,
  MagnifyingGlass,
  Microphone,
  PaintBrush,
  Plus,
  SlidersHorizontal,
  SpinnerGap,
  SquaresFour,
  Terminal,
  Trash,
  X,
} from '@phosphor-icons/react';
import { PRESETS, ICONS, ModelIcon, createProvider, inferIcon } from '../lib/providers';
import { API_FORMATS } from '../lib/provider-formats.js';
import { MODEL_KINDS, enabledModels, inferModelKind } from '../../shared/model-capabilities.js';
import { isLocalModelUrl } from '../../shared/local-models.js';
import { applyModelAutofill } from '../../shared/model-pricing.js';
import { MAX_SYSTEM_PROMPT_LENGTH, normalizeSystemPromptMode } from '../../shared/system-prompt.js';
import { accounts } from '#workspace-edition';
import ModelPricing from './ModelPricing.jsx';
import ChoiceMenu from './ChoiceMenu.jsx';
import ColorPicker from './ColorPicker.jsx';
import PricingAutofill from './PricingAutofill.jsx';
import CustomProviderForm from './CustomProviderForm.jsx';
import ProviderHeaders from './ProviderHeaders.jsx';
import VoiceSettings from './VoiceSettings.jsx';
import {
  COLOR_GROUPS,
  COLOR_PRESET_LIST,
  COLOR_TOKENS,
  DEFAULT_COLORS,
  colorToken,
  createColorSettingsFromPreset,
  isHexColor,
  normalizeColorSettings,
  toPickerHex,
  updatePaletteAccent,
} from '../lib/theme.js';
import '../settings.css';

const tabs = [
  { id: 'providers', label: 'Providers', icon: SquaresFour },
  { id: 'web', label: 'Web search', icon: Globe },
  { id: 'voice', label: 'Voice', icon: Microphone },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'colors', label: 'Colors', icon: PaintBrush },
  { id: 'data', label: 'Data & backups', icon: Database },
];
const agentTab = { id: 'agent', label: 'Agent', icon: Terminal };
const PRESET_PREVIEW_COUNT = 8;
const iconOptions = ICONS.map(({ id, name }) => ({ value: id, label: name }));
const formatOptions = API_FORMATS.map(({ id, name }) => ({ value: id, label: name }));
const modelKindOptions = MODEL_KINDS.map(({ id, name }) => ({ value: id, label: name }));
const systemPromptOptions = [
  { value: 'default', label: 'Use default', detail: 'Send Hydroxide’s built-in instructions and the current date, time, and timezone.' },
  { value: 'append', label: 'Add to default', detail: 'Send your instructions with Hydroxide’s built-in prompt.' },
  { value: 'replace', label: 'Replace', detail: 'Send only your instructions. Leaving them blank sends no system prompt.' },
  { value: 'off', label: 'Off', detail: 'Request chat replies without a system prompt.' },
];
const imageApiOptions = [
  { value: 'auto', label: 'Automatic' },
  { value: 'openai', label: 'OpenAI-compatible Images' },
  { value: 'gemini', label: 'Gemini native images' },
  { value: 'openrouter', label: 'OpenRouter Images' },
  { value: 'xai', label: 'xAI Images' },
];
const SEARCH_PROVIDERS = {
  tavily: { name: 'Tavily', keyUrl: 'https://app.tavily.com', placeholder: 'tvly-…' },
  exa: {
    name: 'Exa',
    keyUrl: 'https://dashboard.exa.ai/api-keys',
    placeholder: 'Enter your Exa API key',
  },
};
const StoredSecret = accounts?.StoredSecret;

function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      className="settings-switch"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function SecretInput({ value, onChange, placeholder, label, id }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="settings-secret">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        spellCheck="false"
        value={value || ''}
        onChange={onChange}
        placeholder={placeholder}
        aria-label={label}
      />
      <button
        type="button"
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        title={`${visible ? 'Hide' : 'Show'} key`}
        onClick={() => setVisible(!visible)}
      >
        {visible ? <EyeSlash size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

function ColorHexInput({ value, label, onChange }) {
  const [draft, setDraft] = useState(null);
  return (
    <input
      type="text"
      value={draft ?? value}
      maxLength={9}
      spellCheck={false}
      aria-label={`${label} hex value`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== null && isHexColor(draft)) onChange(draft.trim().toLowerCase());
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

export default function Settings({
  settings,
  compact,
  agentEnabled,
  agentControls,
  classifier,
  onClassifierChange,
  account: username,
  cloudStatus,
  live,
  onSignOut,
  connectionFetch = fetch,
  connection,
  onSaveCredential,
  onAddCloudProvider,
  onChange,
  onClose,
  onExport,
  onImport,
  onDeleteAllChats,
  canDeleteAllChats,
  initialTab = 'providers',
  notification,
  onDismissNotification,
}) {
  const account = accounts ? username : null;
  const availableTabs = agentEnabled ? [...tabs.slice(0, 1), agentTab, ...tabs.slice(1)] : tabs;
  const [selectedTab, setTab] = useState(initialTab);
  const [barOverflow, setBarOverflow] = useState('none');
  const activeTab = availableTabs.find((item) => item.id === selectedTab) ?? availableTabs[0];
  const tab = activeTab.id;
  const [selectedId, setSelectedId] = useState(settings.providers[0]?.id || '');
  const [adding, setAdding] = useState(!settings.providers.length);
  const [customizing, setCustomizing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importSuccess, setImportSuccess] = useState('');
  const [filter, setFilter] = useState('');
  const [modelKindFilter, setModelKindFilter] = useState('all');
  const [pricingEditor, setPricingEditor] = useState(null);
  const [autofillOpen, setAutofillOpen] = useState(false);
  const [manualId, setManualId] = useState('');
  const [manualKind, setManualKind] = useState('auto');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [backupCategory, setBackupCategory] = useState('all');
  const [allPresetsShown, setAllPresetsShown] = useState(false);
  const [editingPalette, setEditingPalette] = useState(null);
  const [prefersDark, setPrefersDark] = useState(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const dialog = useRef(null);
  const scroll = useRef(null);
  const mobileBar = useRef(null);
  const abort = useRef(null);
  const latest = useRef(settings);
  const formId = useId();
  latest.current = settings;
  const searchProvider = settings.webSearch.provider;
  const systemPromptMode = normalizeSystemPromptMode(settings);
  const searchConnection = SEARCH_PROVIDERS[searchProvider];
  const provider =
    settings.providers.find((item) => item.id === selectedId) || settings.providers[0];
  const models = provider?.models || [];
  const modelCounts = models.reduce(
    (counts, model) => {
      counts[inferModelKind(model)]++;
      return counts;
    },
    { all: models.length, chat: 0, image: 0, video: 0, other: 0 },
  );
  const filteredModels = models.filter(
    (model) =>
      `${model.id} ${model.name}`.toLowerCase().includes(filter.toLowerCase()) &&
      (modelKindFilter === 'all' || inferModelKind(model) === modelKindFilter),
  );
  const selectedModels = models.filter((model) => model.enabled !== false).length;
  const colorSettings = normalizeColorSettings(settings.colors);
  const colorMode = colorSettings.mode;
  const activePalette = colorMode === 'system' ? (prefersDark ? 'dark' : 'light') : colorMode;
  const colorPaletteName = editingPalette ?? activePalette;
  const colorPalette = colorSettings[colorPaletteName];

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const updatePreference = () => setPrefersDark(media.matches);
    media.addEventListener('change', updatePreference);
    return () => media.removeEventListener('change', updatePreference);
  }, []);

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const settingsDialog = dialog.current;
    settingsDialog?.showModal();
    return () => {
      abort.current?.abort();
      settingsDialog?.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected)
        previouslyFocused.focus();
    };
  }, []);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
    if (!compact) return;
    const bar = mobileBar.current;
    const active = bar?.querySelector('.settings-mobile-tab.active');
    if (!bar || !active) return;
    const barRect = bar.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const margin = 36;
    if (activeRect.left < barRect.left + margin) {
      bar.scrollBy({ left: activeRect.left - (barRect.left + margin) });
    } else if (activeRect.right > barRect.right - margin) {
      bar.scrollBy({ left: activeRect.right - (barRect.right - margin) });
    }
  }, [compact, tab]);

  useEffect(() => {
    if (!compact) return;
    const bar = mobileBar.current;
    if (!bar) return;
    let active = true;
    const update = () => {
      if (!active) return;
      const barRect = bar.getBoundingClientRect();
      const first = bar.firstElementChild;
      const last = bar.lastElementChild;
      if (!first || !last) return setBarOverflow('none');
      const hasStart = first.getBoundingClientRect().left < barRect.left - 1;
      const hasEnd = last.getBoundingClientRect().right > barRect.right + 1;
      setBarOverflow(hasStart && hasEnd ? 'both' : hasStart ? 'start' : hasEnd ? 'end' : 'none');
    };
    update();
    bar.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => {
      active = false;
      bar.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [compact, availableTabs.length, tab]);

  useEffect(() => {
    abort.current?.abort();
    setImporting(false);
    setImportError('');
    setImportSuccess('');
    setFilter('');
    setModelKindFilter('all');
    setPricingEditor(null);
    setAutofillOpen(false);
    setManualId('');
    setManualKind('auto');
    setConfirmDelete(false);
  }, [selectedId]);

  function update(patch) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    onChange(next);
  }
  function updateProvider(patch, id = provider?.id) {
    update({
      providers: latest.current.providers.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    });
  }
  function applyAutofill(providerId, suggestions, override) {
    const current = latest.current.providers.find((item) => item.id === providerId);
    if (!current || !Array.isArray(suggestions)) return 0;
    const byId = new Map(suggestions.map((item) => [item.id, item]));
    let count = 0;
    const updated = current.models.map((model) => {
      const next = applyModelAutofill(model, byId.get(model.id), override);
      if (next !== model) count++;
      return next;
    });
    if (count) updateProvider({ models: updated }, providerId);
    return count;
  }
  function updateModel(id, patch) {
    updateProvider({
      models: models.map((model) => (model.id === id ? { ...model, ...patch } : model)),
    });
  }
  async function addProvider(preset) {
    const added = { ...createProvider(preset), apiKey: preset.apiKey || '' };
    try {
      if (onAddCloudProvider) await onAddCloudProvider(added);
      else update({ providers: [...latest.current.providers, added] });
    } catch (error) {
      if (customizing) throw error;
      setImportError(error.message);
      return;
    }
    setSelectedId(added.id);
    setAdding(false);
    setCustomizing(false);
  }
  function removeProvider() {
    const remaining = latest.current.providers.filter((item) => item.id !== provider.id);
    update({ providers: remaining });
    setSelectedId(remaining[0]?.id || '');
    setConfirmDelete(false);
    if (!remaining.length) setAdding(true);
  }
  async function importModels() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const providerId = provider.id;
    setImporting(true);
    setImportError('');
    setImportSuccess('');
    try {
      const response = await connectionFetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(account ? { providerId } : { provider }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error || data.message || 'Could not fetch models. Check your endpoint and key.',
        );
      if (!Array.isArray(data.models))
        throw new Error(
          'The provider returned an unexpected model list. You can add a model manually below.',
        );
      if (controller.signal.aborted) return;
      const existing =
        latest.current.providers.find((item) => item.id === providerId)?.models || [];
      const existingById = new Map(existing.map((model) => [model.id, model]));
      const seen = new Set();
      const discovered = data.models
        .map((model) => (typeof model === 'string' ? { id: model, name: model } : model))
        .filter((model) => model?.id && !seen.has(model.id) && seen.add(model.id))
        .map((model) => {
          const previous = existingById.get(model.id);
          return {
            ...model,
            name: previous?.name || model.name || model.id,
            icon: previous?.icon || model.icon || inferIcon(model.id, provider.icon),
            enabled: previous?.enabled !== false,
            kind: previous?.kind || 'auto',
            pricing: previous?.pricing,
            detectedKind:
              model.detectedKind ||
              inferModelKind({ ...model, kind: 'auto', detectedKind: undefined }),
          };
        });
      updateProvider({ models: discovered }, providerId);
      setFilter('');
      setModelKindFilter('all');
      setImportSuccess(
        discovered.length
          ? `Found ${discovered.length} model${discovered.length === 1 ? '' : 's'}. Choose which appear in your selector.`
          : 'This endpoint returned no models. Add a model ID manually below.',
      );
    } catch (error) {
      if (error.name !== 'AbortError')
        setImportError(
          error.message ||
            'Unable to connect. Check the provider’s base URL and API key, then try Import models again.',
        );
    } finally {
      if (!controller.signal.aborted) setImporting(false);
    }
  }
  function addManualModel(event) {
    event.preventDefault();
    const id = manualId.trim();
    if (!id) {
      setImportError('Enter a model ID from your provider, then choose Add model.');
      event.currentTarget.querySelector('input')?.focus();
      return;
    }
    if (models.some((model) => model.id === id)) {
      setImportError('That model is already in this provider.');
      return;
    }
    updateProvider({
      models: [
        ...models,
        {
          id,
          name: id,
          icon: inferIcon(id, provider.icon),
          enabled: true,
          kind: manualKind,
          detectedKind: inferModelKind(id),
        },
      ],
    });
    setManualId('');
    setImportError('');
  }
  function selectProvider(id) {
    setSelectedId(id);
    setAdding(false);
    setCustomizing(false);
  }
  function updateColorSettings(patch) {
    update({ colors: normalizeColorSettings({ ...colorSettings, ...patch }) });
  }
  function updateColorToken(paletteName, key, value) {
    if (key === 'accent') {
      update({ colors: updatePaletteAccent(colorSettings, paletteName, value) });
      return;
    }
    if (value === colorSettings[paletteName][key]) return;
    updateColorSettings({
      preset: 'custom',
      [paletteName]: { ...colorSettings[paletteName], [key]: value },
    });
  }
  function applyPreset(id) {
    update({ colors: createColorSettingsFromPreset(id, colorSettings.mode) });
  }

  const close = () => {
    abort.current?.abort();
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className={`settings-dialog ${compact ? 'settings-compact' : ''} ${settings.effects === false ? 'settings-effects-off' : ''}`}
      aria-labelledby={`${formId}-title`}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <div className="settings-shell">
        {compact && (
          <header className="settings-mobile-header">
            <button
              type="button"
              className="settings-mobile-back"
              onClick={close}
              aria-label="Close settings"
            >
              <ArrowLeft size={24} aria-hidden="true" />
            </button>
            <h1 id={`${formId}-title`} className="visually-hidden">
              Settings
            </h1>
            <nav
              className="settings-mobile-bar"
              data-overflow={barOverflow}
              ref={mobileBar}
              aria-label="Settings sections"
            >
              {availableTabs.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={`settings-mobile-tab ${tab === item.id ? 'active' : ''}`}
                  aria-current={tab === item.id ? 'page' : undefined}
                  onClick={() => setTab(item.id)}
                >
                  <item.icon
                    size={16}
                    weight={tab === item.id ? 'duotone' : 'regular'}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </header>
        )}
        {compact && (
          <p className="visually-hidden" role="status" aria-live="polite">
            {activeTab.label} settings
          </p>
        )}
        <aside className="settings-rail">
          <div className="settings-rail-title">
            <SlidersHorizontal size={21} weight="duotone" />
            <span id={compact ? undefined : `${formId}-title`}>Settings</span>
          </div>
          <nav aria-label="Settings sections">
            {availableTabs.map((item) => (
              <button
                type="button"
                key={item.id}
                className={tab === item.id ? 'settings-tab active' : 'settings-tab'}
                aria-current={tab === item.id ? 'page' : undefined}
                onClick={() => setTab(item.id)}
              >
                <item.icon
                  className="settings-tab-icon"
                  size={19}
                  weight={tab === item.id ? 'duotone' : 'regular'}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="settings-device-note">
            <Database size={17} />
            <span>{account || 'Stored on this device'}</span>
          </div>
        </aside>
        <section className="settings-main">
          <button
            type="button"
            className="settings-close"
            onClick={close}
            aria-label="Close settings"
            title="Close settings (Esc)"
          >
            <X size={20} />
          </button>
          <div className="settings-scroll" ref={scroll}>
            <div className="settings-panel" key={tab}>
            {tab === 'providers' && (
              <>
                <header className="settings-page-heading">
                  <h2>Model connections</h2>
                  <p>Connect a provider and choose which models to enable.</p>
                </header>
                {compact ? (
                  <div className="settings-provider-picker">
                    <div className="settings-field">
                      <span>Provider</span>
                      <ChoiceMenu
                        label="Provider"
                        value={adding ? '__add' : provider?.id || ''}
                        placeholder={settings.providers.length ? 'Choose a provider' : 'No providers yet'}
                        options={[
                          ...settings.providers.map((item) => ({
                            value: item.id,
                            label: item.name || 'Untitled provider',
                          })),
                          { value: '__add', label: 'Add a new provider' },
                        ]}
                        disabled={adding && !settings.providers.length}
                        onChange={(value) => {
                          if (value === '__add') {
                            setAdding(true);
                            setCustomizing(false);
                            return;
                          }
                          selectProvider(value);
                        }}
                      />
                    </div>
                  </div>
                ) : (
                <div className="settings-provider-strip" aria-label="Configured providers">
                  {settings.providers.map((item) => (
                    <button
                      type="button"
                      className={`provider-chip ${provider?.id === item.id && !adding ? 'active' : ''}`}
                      aria-pressed={provider?.id === item.id && !adding}
                      key={item.id}
                      onClick={() => selectProvider(item.id)}
                    >
                      <ModelIcon icon={item.icon} size={18} />
                      <span>{item.name}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`provider-chip provider-add ${adding && !customizing ? 'active' : ''}`}
                    onClick={() => {
                      setAdding(customizing || !adding || !settings.providers.length);
                      setCustomizing(false);
                    }}
                    aria-expanded={adding && !customizing}
                  >
                    <Plus size={17} />
                    Add provider
                  </button>
                  <button
                    type="button"
                    className={`provider-chip provider-add ${customizing ? 'active' : ''}`}
                    onClick={() => {
                      setAdding(true);
                      setCustomizing(true);
                    }}
                    aria-expanded={adding && customizing}
                  >
                    <Plus size={17} />
                    Add custom provider
                  </button>
                </div>
                )}
                {adding && customizing && (
                  <CustomProviderForm
                    cloud={Boolean(account)}
                    onCreate={addProvider}
                    onCancel={() => {
                      setCustomizing(false);
                      setAdding(!settings.providers.length);
                    }}
                  />
                )}
                {adding && !customizing && (
                  <section className="provider-preset-section" aria-label="Choose a provider">
                    <div className="settings-section-title">
                      <h3>Choose a provider</h3>
                      <span>Every preset is fully editable</span>
                    </div>
                    <div className="provider-presets">
                      {PRESETS.map((preset) => (
                        <button
                          type="button"
                          key={preset.id}
                          className="provider-preset"
                          onClick={() =>
                            preset.id === 'custom' ? setCustomizing(true) : addProvider(preset)
                          }
                        >
                          <ModelIcon icon={preset.icon} size={26} />
                          <span>
                            <strong>{preset.name}</strong>
                            <small>
                              {preset.description ||
                                (preset.type === 'anthropic'
                                  ? 'Anthropic compatible'
                                  : preset.type === 'responses'
                                    ? 'Responses compatible'
                                    : 'OpenAI compatible')}
                            </small>
                          </span>
                          <Plus size={16} />
                        </button>
                      ))}
                      {!PRESETS.some((item) => item.id === 'custom') && (
                        <button
                          type="button"
                          className="provider-preset"
                          onClick={() => setCustomizing(true)}
                        >
                          <Plus size={26} />
                          <span>
                            <strong>Custom provider</strong>
                            <small>Any compatible endpoint</small>
                          </span>
                          <Plus size={16} />
                        </button>
                      )}
                    </div>
                  </section>
                )}
                {provider && !adding && (
                  <>
                    <div className="provider-config-heading">
                      <div className="provider-emblem">
                        <ModelIcon icon={provider.icon} size={28} />
                      </div>
                      <div>
                        <h3>{provider.name || 'Untitled provider'}</h3>
                        <p>
                          {models.length
                            ? `${selectedModels} of ${models.length} models enabled`
                            : 'Ready when you are'}
                        </p>
                      </div>
                      <div className="provider-enable">
                        <span>Enabled</span>
                        <Switch
                          checked={provider.enabled !== false}
                          onChange={(value) => updateProvider({ enabled: value })}
                          label="Enable provider"
                        />
                      </div>
                    </div>
                    <div className="settings-form-grid">
                      <label className="settings-field">
                        <span>Display name</span>
                        <input
                          value={provider.name || ''}
                          onChange={(event) => updateProvider({ name: event.target.value })}
                          placeholder="My provider"
                        />
                      </label>
                      <div className="settings-field">
                        <span>API format</span>
                        <ChoiceMenu label="API format" value={provider.type || 'openai'} options={formatOptions}
                          onChange={(type) => updateProvider({ type })} />
                      </div>
                      <label className="settings-field settings-field-wide">
                        <span>Base URL</span>
                        <input
                          type="url"
                          value={provider.baseUrl || ''}
                          onChange={(event) => updateProvider({ baseUrl: event.target.value })}
                          placeholder="https://api.openai.com/v1"
                          autoComplete="off"
                          spellCheck="false"
                        />
                        <small>
                          Uses {API_FORMATS.find((format) => format.id === provider.type)?.endpoint}
                          . The server connects directly to your endpoint. No browser CORS setup.
                        </small>
                      </label>
                      {account && isLocalModelUrl(provider.baseUrl) && (
                        <div className="settings-field settings-field-wide">
                          <span>Computer for this local provider</span>
                          <ChoiceMenu
                            label="Computer for this local provider"
                            value={provider.localDeviceId || 'any'}
                            options={[
                              { value: 'any', label: 'Any connected computer' },
                              ...(connection?.devices || []).map((device) => ({
                                value: device.id,
                                label: `${device.name}${device.online ? '' : ' (offline)'}`,
                              })),
                            ]}
                            onChange={(value) => updateProvider({ localDeviceId: value === 'any' ? '' : value })}
                          />
                          <small>
                            Hydroxide Cloud sends this provider’s requests to that computer. Keep Hydroxide
                            running there and connect it under Settings → Agent → Remote devices.
                          </small>
                        </div>
                      )}
                      <div className="settings-field settings-field-key">
                        <label htmlFor={`${formId}-provider-key`}>API key</label>
                        {account ? <StoredSecret
                          key={provider.id}
                          id={`${formId}-provider-key`}
                          label="Provider API key"
                          configured={provider.hasApiKey}
                          onSave={(value, clear) => onSaveCredential({ providerId: provider.id, baseUrl: provider.baseUrl }, value, clear)}
                        /> : <SecretInput
                          id={`${formId}-provider-key`}
                          value={provider.apiKey}
                          onChange={(event) => updateProvider({ apiKey: event.target.value })}
                          label="Provider API key"
                          placeholder="Enter your API key"
                        />}
                        <small>{account ? 'Encrypted on the server and used for this provider’s HTTPS origin.' : 'Stored on this device and used by your local backend.'}</small>
                      </div>
                      <div className="settings-field">
                        <span>Default icon</span>
                        <ChoiceMenu label="Default icon" value={provider.icon || iconOptions[0]?.value} options={iconOptions}
                          onChange={(icon) => updateProvider({ icon })} />
                      </div>
                      <div className="settings-field settings-field-wide">
                        <span>Image generation API</span>
                        <ChoiceMenu label="Image generation API" value={provider.imageApi || 'auto'} options={imageApiOptions}
                          onChange={(imageApi) => updateProvider({ imageApi })} />
                        <small>
                          Used by image models independently of the chat format. Automatic
                          recognizes Gemini, OpenRouter, and xAI endpoints and uses the OpenAI
                          Images API for other providers.
                        </small>
                      </div>
                    </div>
                    <ProviderHeaders
                      headers={provider.customHeaders || []}
                      collapsible={compact}
                      onChange={(customHeaders) => updateProvider({ customHeaders })}
                      onSaveValue={account ? (headerId, value, clear) => onSaveCredential({
                        providerId: provider.id, baseUrl: provider.baseUrl, headerId,
                      }, value, clear) : undefined}
                    />
                    <section className="provider-model-section">
                      <div className="settings-section-title">
                        <div>
                          <h3>Models</h3>
                          <p>
                            Enable models for their own picker. Automatic types can be overridden.
                          </p>
                        </div>
                        <div className="provider-model-actions">
                          {models.length > 0 && (
                            <button
                              type="button"
                              className="settings-button settings-button-secondary"
                              aria-expanded={autofillOpen}
                              onClick={() => setAutofillOpen(!autofillOpen)}
                            >
                              Autofill pricing
                            </button>
                          )}
                          <button
                            type="button"
                            className="settings-button settings-button-primary"
                            onClick={importModels}
                            disabled={importing || !provider.baseUrl?.trim()}
                          >
                            {importing ? (
                              <SpinnerGap className="settings-spinner" size={17} />
                            ) : (
                              <ArrowDown size={17} />
                            )}
                            {importing ? 'Discovering…' : 'Import models'}
                          </button>
                        </div>
                      </div>
                      {autofillOpen && models.length > 0 && (
                        <PricingAutofill
                          key={provider.id}
                          cloud={Boolean(account)}
                          connectionFetch={connectionFetch}
                          provider={provider}
                          providers={settings.providers}
                          onApply={applyAutofill}
                        />
                      )}
                      {importError && (
                        <div className="settings-message error" role="alert">
                          <Info size={18} />
                          <span>{importError}</span>
                        </div>
                      )}
                      <div
                        className={importSuccess ? 'settings-message success' : 'visually-hidden'}
                        role="status"
                        aria-live="polite"
                      >
                        {importSuccess && <CheckCircle size={18} />}
                        <span>{importSuccess}</span>
                      </div>
                      {models.length > 0 ? (
                        <>
                          <div
                            className="provider-kind-filters"
                            role="group"
                            aria-label="Filter models by type"
                          >
                            {[
                              { id: 'all', name: 'All' },
                              { id: 'chat', name: 'Chat' },
                              { id: 'image', name: 'Images' },
                              { id: 'video', name: 'Video' },
                              { id: 'other', name: 'Other' },
                            ].map((kind) => (
                              <button
                                type="button"
                                key={kind.id}
                                className={modelKindFilter === kind.id ? 'active' : ''}
                                aria-pressed={modelKindFilter === kind.id}
                                onClick={() => setModelKindFilter(kind.id)}
                              >
                                {kind.name}
                                <span>{modelCounts[kind.id]}</span>
                              </button>
                            ))}
                          </div>
                          <div className="provider-model-toolbar">
                            <label className="provider-select-all">
                              <input
                                type="checkbox"
                                checked={
                                  filteredModels.length > 0 &&
                                  filteredModels.every((model) => model.enabled !== false)
                                }
                                onChange={(event) => {
                                  const ids = new Set(filteredModels.map((model) => model.id));
                                  updateProvider({
                                    models: models.map((model) =>
                                      ids.has(model.id)
                                        ? { ...model, enabled: event.target.checked }
                                        : model,
                                    ),
                                  });
                                }}
                                aria-label="Enable all visible models"
                              />
                              <span>{selectedModels} selected</span>
                            </label>
                            <label className="provider-model-search">
                              <MagnifyingGlass size={16} />
                              <input
                                value={filter}
                                onChange={(event) => setFilter(event.target.value)}
                                placeholder="Filter models…"
                                aria-label="Filter models"
                              />
                            </label>
                          </div>
                          <div className="provider-model-list">
                            {filteredModels.map((model) => (
                              <div
                                className={`provider-model-row ${model.enabled !== false ? 'enabled' : ''}`}
                                key={model.id}
                              >
                                <input
                                  type="checkbox"
                                  checked={model.enabled !== false}
                                  onChange={(event) =>
                                    updateModel(model.id, { enabled: event.target.checked })
                                  }
                                  aria-label={`Enable ${model.name || model.id}`}
                                />
                                <ModelIcon icon={model.icon || provider.icon} size={20} />
                                <label className="provider-model-name">
                                  <input
                                    value={model.name || ''}
                                    placeholder={model.id}
                                    onChange={(event) =>
                                      updateModel(model.id, { name: event.target.value })
                                    }
                                    aria-label={`Display name for ${model.id}`}
                                  />
                                  <span dir="auto">{model.id}</span>
                                </label>
                                <div className="provider-model-controls">
                                  <ChoiceMenu
                                    className="provider-model-kind"
                                    value={model.kind || 'auto'}
                                    onChange={(kind) => updateModel(model.id, { kind })}
                                    label={`Model type for ${model.id}`}
                                    options={modelKindOptions.map((option) => option.value === 'auto' ? {
                                      ...option,
                                      label: `Auto: ${MODEL_KINDS.find((item) => item.id === inferModelKind({ ...model, kind: 'auto' }))?.name || 'Chat'}`,
                                    } : option)}
                                  />
                                  <ChoiceMenu
                                    className="provider-model-icon"
                                    value={model.icon || provider.icon || iconOptions[0]?.value}
                                    onChange={(icon) => updateModel(model.id, { icon })}
                                    label={`Icon for ${model.id}`}
                                    options={iconOptions}
                                  />
                                  <button
                                    type="button"
                                    className={`provider-model-pricing-button${model.pricing ? ' configured' : ''}`}
                                    aria-label={`Edit pricing for ${model.id}`}
                                    aria-expanded={pricingEditor === model.id}
                                    onClick={() => setPricingEditor(pricingEditor === model.id ? null : model.id)}
                                  >
                                    Pricing
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  className="provider-model-remove"
                                  aria-label={`Remove ${model.id}`}
                                  title="Remove model"
                                  onClick={() =>
                                    updateProvider({
                                      models: models.filter((item) => item.id !== model.id),
                                    })
                                  }
                                >
                                  <X size={14} />
                                </button>
                                {pricingEditor === model.id && (
                                  <ModelPricing
                                    model={model}
                                    onChange={(pricing) => updateModel(model.id, { pricing })}
                                  />
                                )}
                              </div>
                            ))}
                            {!filteredModels.length && (
                              <p className="provider-model-no-match">
                                No models match this type and search.
                              </p>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="provider-model-empty">
                          <SquaresFour size={28} weight="duotone" />
                          <strong>A whole world of models awaits.</strong>
                          <span>Import from your provider, or add a model ID below.</span>
                        </div>
                      )}
                      <form className="provider-manual-form" onSubmit={addManualModel} noValidate>
                        <label className="settings-field provider-manual-id-field">
                          <span>Model ID</span>
                          <input
                            value={manualId}
                            onChange={(event) => setManualId(event.target.value)}
                            placeholder="Or add a model ID manually…"
                            aria-label="Manual model ID"
                            required
                            autoComplete="off"
                            spellCheck="false"
                          />
                        </label>
                        <div className="settings-field provider-manual-type-field">
                          <span>Model type</span>
                          <ChoiceMenu
                            value={manualKind}
                            onChange={setManualKind}
                            label="Manual model type"
                            className="provider-manual-kind"
                            options={modelKindOptions}
                          />
                        </div>
                        <button type="submit" className="settings-button settings-button-secondary">
                          <Plus size={16} />
                          Add model
                        </button>
                      </form>
                    </section>
                    <div className="provider-remove-row">
                      {confirmDelete ? (
                        <>
                          <span>Remove this provider and its models?</span>
                          <button
                            type="button"
                            className="settings-text-button"
                            onClick={() => setConfirmDelete(false)}
                          >
                            Keep provider
                          </button>
                          <button
                            type="button"
                            className="settings-text-button danger"
                            onClick={removeProvider}
                          >
                            Remove
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="settings-text-button danger"
                          onClick={() => setConfirmDelete(true)}
                        >
                          <Trash size={15} />
                          Remove provider
                        </button>
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            {tab === 'web' && (
              <>
                <header className="settings-page-heading">
                  <h2>Web search</h2>
                  <p>Choose Tavily or Exa for web search.</p>
                </header>
                <div className="settings-feature-heading">
                  <div className="settings-feature-icon">
                    <Globe size={30} weight="duotone" />
                  </div>
                  <div>
                    <h3>Search and sources</h3>
                    <p>
                      The model can search and read web pages. Sources appear with its response.
                    </p>
                  </div>
                </div>
                <div className="settings-field settings-web-key">
                  <span>Search provider</span>
                  <ChoiceMenu label="Search provider" value={searchProvider}
                    options={Object.entries(SEARCH_PROVIDERS).map(([value, item]) => ({ value, label: item.name }))}
                    onChange={(provider) => update({ webSearch: { ...settings.webSearch, provider } })} />
                  <small>Choose which service handles your model’s search and page requests.</small>
                </div>
                <div className="settings-field settings-web-key">
                  <label htmlFor={`${formId}-${searchProvider}`}>
                    {searchConnection.name} API key
                  </label>
                  {account ? <StoredSecret
                    key={searchProvider}
                    id={`${formId}-${searchProvider}`}
                    label={`${searchConnection.name} API key`}
                    configured={settings[searchProvider]?.hasApiKey}
                    onSave={(value, clear) => onSaveCredential({ searchId: searchProvider }, value, clear)}
                  /> : <SecretInput
                    key={searchProvider}
                    id={`${formId}-${searchProvider}`}
                    value={settings[searchProvider]?.apiKey}
                    onChange={(event) =>
                      update({
                        [searchProvider]: {
                          ...settings[searchProvider],
                          apiKey: event.target.value,
                        },
                      })
                    }
                    placeholder={searchConnection.placeholder}
                    label={`${searchConnection.name} API key`}
                  />}
                  <small>
                    Need a key?{' '}
                    <a href={searchConnection.keyUrl} target="_blank" rel="noreferrer">
                      Get one from {searchConnection.name} <ArrowSquareOut size={12} />
                    </a>
                  </small>
                </div>
                <div className="settings-option-row">
                  <div>
                    <strong>Web search by default</strong>
                    <p>
                      Start new chats with web tools available. The model searches only when needed.
                    </p>
                  </div>
                  <Switch
                    checked={settings.webSearch.enabled}
                    onChange={(value) =>
                      update({ webSearch: { ...settings.webSearch, enabled: value } })
                    }
                    label="Enable web search by default"
                  />
                </div>
                <div className="settings-note">
                  <Info size={19} />
                  <p>
                    Only queries and URLs chosen by the model are sent to {searchConnection.name}.
                    Web tools require a model that supports tool calling. Search and page requests
                    may incur charges on your {searchConnection.name} account.
                  </p>
                </div>
              </>
            )}

            {tab === 'voice' && <VoiceSettings voice={settings.voice} onChange={(voice) => update({ voice })}
              account={account} onSaveCredential={onSaveCredential}
              StoredSecret={StoredSecret} SecretInput={SecretInput} />}

            {agentEnabled && tab === 'agent' && (
              <>
                <header className="settings-page-heading">
                  <h2>Agent</h2>
                  <p>Manage devices, extensions, and automatic approvals.</p>
                </header>
                {agentControls}
                <div className="settings-field settings-web-key">
                  <span>Approval classifier model</span>
                  <ChoiceMenu label="Approval classifier model"
                    value={classifier ? JSON.stringify([classifier.providerId, classifier.modelId]) : ''}
                    placeholder="Choose a classifier model"
                    options={[
                      { value: '', label: 'Choose a classifier model' },
                      ...enabledModels(settings.providers).map((model) => ({
                        value: JSON.stringify([model.provider.id, model.id]),
                        label: `${model.name} · ${model.provider.name}`,
                      })),
                    ]}
                    onChange={(value) => {
                      const [providerId, modelId] = value ? JSON.parse(value) : [];
                      onClassifierChange(value ? { providerId, modelId } : null);
                    }}
                  />
                  <small>Choose a different model from the one running the agent. It receives the proposed commands and file diffs. High-risk or uncertain actions are sent to you for review.</small>
                </div>
              </>
            )}

            {tab === 'preferences' && (
              <>
                <header className="settings-page-heading">
                  <h2>Preferences</h2>
                </header>
                {account && (
                  <section aria-labelledby="live-sync-heading">
                    <div className="settings-section-title">
                      <div>
                        <h3 id="live-sync-heading">Live sync</h3>
                        <p>Choose what follows you on this device. Chats and settings still save to your account.</p>
                      </div>
                    </div>
                    {accounts.liveOptions.map(({ id, label, detail }) => (
                      <div className="settings-option-row" key={id}>
                        <div><strong>{label}</strong><p>{detail}</p></div>
                        <Switch checked={live.preferences[id]} onChange={(value) => live.toggle(id, value)} label={label} />
                      </div>
                    ))}
                  </section>
                )}
                <div className="settings-option-row">
                  <div>
                    <strong>Automatic chat titles</strong>
                    <p>Ask your model for a short title after its first response.</p>
                  </div>
                  <Switch
                    checked={settings.autoRename !== false}
                    onChange={(value) => update({ autoRename: value })}
                    label="Automatically rename chats"
                  />
                </div>
                <div className="settings-option-row">
                  <div>
                    <strong>Allow image requests in chat</strong>
                    <p>
                      Hydroxide can prepare an image prompt. You choose an image model and click
                      Generate before any image request is sent.
                    </p>
                  </div>
                  <Switch
                    checked={settings.imageRequests !== false}
                    onChange={(value) => update({ imageRequests: value })}
                    label="Allow image requests in chat"
                  />
                </div>
                <div className="settings-option-row">
                  <div>
                    <strong>Visual effects</strong>
                    <p>Animate the background, composer, and responses.</p>
                  </div>
                  <Switch
                    checked={settings.effects !== false}
                    onChange={(value) => update({ effects: value })}
                    label="Enable visual effects"
                  />
                </div>
                <p className="settings-muted-note">
                  Your system’s reduced motion preference is always respected.
                </p>
                <div className="settings-field settings-system-field">
                  <span>System prompt</span>
                  <ChoiceMenu
                    label="System prompt"
                    value={systemPromptMode}
                    options={systemPromptOptions}
                    onChange={(systemPromptMode) => update({ systemPromptMode })}
                  />
                  <small>{systemPromptOptions.find(({ value }) => value === systemPromptMode).detail}</small>
                  {(systemPromptMode === 'append' || systemPromptMode === 'replace') && (
                    <label className="settings-field">
                      <span>System instructions</span>
                      <textarea
                        value={settings.systemPrompt || ''}
                        onChange={(event) => update({ systemPrompt: event.target.value })}
                        maxLength={MAX_SYSTEM_PROMPT_LENGTH}
                        rows={5}
                        placeholder="Enter instructions for the model."
                      />
                    </label>
                  )}
                </div>
                <div className="settings-option-row">
                  <div>
                    <strong>Temperature</strong>
                    <p>Turn off to use the model’s default temperature.</p>
                  </div>
                  <Switch
                    checked={settings.temperatureEnabled !== false}
                    onChange={(value) => update({ temperatureEnabled: value })}
                    label="Set custom temperature"
                  />
                </div>
                {settings.temperatureEnabled !== false && (
                  <label className="settings-temperature">
                    <span>
                      Temperature value <output>{Number(settings.temperature ?? 0.7).toFixed(1)}</output>
                    </span>
                    <input
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={settings.temperature ?? 0.7}
                      onChange={(event) => update({ temperature: Number(event.target.value) })}
                    />
                    <small>
                      <span>More focused</span>
                      <span>More expressive</span>
                    </small>
                  </label>
                )}
              </>
            )}

            {tab === 'colors' && (
              <>
                <header className="settings-page-heading">
                  <h2>Colors</h2>
                  <p>Choose a preset or set an accent for the whole workspace.</p>
                </header>
                <section className="color-settings-panel">
                  <div className="settings-section-title">
                    <div>
                      <h3>Appearance</h3>
                      <p>Use a separate palette for light and dark mode, or follow your system.</p>
                    </div>
                  </div>
                  <div className="color-mode-options" role="group" aria-label="Color mode">
                    {[
                      ['system', 'System', 'Follow your device'],
                      ['light', 'Light', 'Always use light'],
                      ['dark', 'Dark', 'Always use dark'],
                    ].map(([id, label, description]) => (
                      <button
                        type="button"
                        key={id}
                        className={`color-mode-option ${colorMode === id ? 'active' : ''}`}
                        aria-pressed={colorMode === id}
                        onClick={() => {
                          setEditingPalette(null);
                          updateColorSettings({ mode: id });
                        }}
                      >
                        <strong>{label}</strong>
                        <span>{description}</span>
                      </button>
                    ))}
                  </div>
                  <div className="color-palette-mode" role="group" aria-label="Palette to edit">
                    <span>Edit palette</span>
                    {['light', 'dark'].map((paletteName) => (
                      <button
                        type="button"
                        key={paletteName}
                        className={colorPaletteName === paletteName ? 'active' : ''}
                        aria-pressed={colorPaletteName === paletteName}
                        onClick={() => setEditingPalette(paletteName)}
                      >
                        {paletteName === 'light' ? 'Light colors' : 'Dark colors'}
                      </button>
                    ))}
                  </div>
                  {colorPaletteName !== activePalette && (
                    <p>These colors will apply when {colorPaletteName} mode is active.</p>
                  )}
                </section>
                <section className="color-settings-panel">
                  <div className="settings-section-title">
                    <div>
                      <h3>Color presets</h3>
                      <p>Presets change both palettes and the animated light field together.</p>
                    </div>
                    <button
                      type="button"
                      className="settings-text-button"
                      onClick={() => update({ colors: structuredClone(DEFAULT_COLORS) })}
                    >
                      Reset colors
                    </button>
                  </div>
                  {compact ? (
                    <div className="color-preset-select">
                      <ChoiceMenu
                        label="Color preset"
                        value={colorSettings.preset}
                        placeholder="Choose a preset"
                        options={[
                          ...(colorSettings.preset === 'custom'
                            ? [{ value: 'custom', label: 'Custom', disabled: true }]
                            : []),
                          ...COLOR_PRESET_LIST.map((preset) => ({
                            value: preset.id,
                            label: preset.label,
                          })),
                        ]}
                        onChange={(id) => applyPreset(id)}
                      />
                    </div>
                  ) : (
                    <>
                      <div className="color-presets">
                        {(allPresetsShown
                          ? COLOR_PRESET_LIST
                          : COLOR_PRESET_LIST.slice(0, PRESET_PREVIEW_COUNT)
                        ).map((preset) => (
                          <button
                            type="button"
                            key={preset.id}
                            className={`color-preset ${colorSettings.preset === preset.id ? 'active' : ''}`}
                            aria-pressed={colorSettings.preset === preset.id}
                            onClick={() => applyPreset(preset.id)}
                          >
                            <span
                              className="color-preset-swatch"
                              style={{
                                '--preset-one': preset.light.accent,
                                '--preset-two': preset.light.magicViolet,
                                '--preset-three': preset.light.magicCyan,
                              }}
                            />
                            <span>
                              <strong>{preset.label}</strong>
                              <small>{preset.description}</small>
                            </span>
                          </button>
                        ))}
                      </div>
                      {COLOR_PRESET_LIST.length > PRESET_PREVIEW_COUNT && (
                        <button
                          type="button"
                          className="settings-button settings-button-secondary color-presets-more"
                          aria-expanded={allPresetsShown}
                          onClick={() => setAllPresetsShown((shown) => !shown)}
                        >
                          {allPresetsShown
                            ? 'Show less'
                            : `Show ${COLOR_PRESET_LIST.length - PRESET_PREVIEW_COUNT} more`}
                        </button>
                      )}
                    </>
                  )}
                </section>
                <section
                  className="color-preview"
                  aria-label="Color preview"
                  style={Object.fromEntries(COLOR_TOKENS.map(({ key, cssVar }) => [cssVar, colorPalette[key]]))}
                >
                  <div className="color-preview-copy">
                    <span className="color-preview-eyebrow">Live preview</span>
                    <strong>Make room for a thought.</strong>
                    <span>See how your selected surfaces and accent work together.</span>
                  </div>
                  <div className="color-preview-actions">
                    <button type="button">Primary action</button>
                    <span>Selected</span>
                  </div>
                </section>
                {COLOR_GROUPS.map((group) => (
                  <section className="color-settings-panel" key={group.id}>
                    <div className="settings-section-title">
                      <div>
                        <h3>{group.label}</h3>
                        <p>{group.description}</p>
                      </div>
                      <span>{colorPaletteName === 'dark' ? 'Dark palette' : 'Light palette'}</span>
                    </div>
                    <div className="color-token-grid">
                      {group.tokens.map((key) => {
                        const metadata = colorToken(key);
                        const label = metadata?.label || key.replace(/([A-Z])/g, ' $1').replace(/^./, (value) => value.toUpperCase());
                        const value = colorPalette[key];
                        return (
                          <div className="color-token" key={`${colorPaletteName}-${key}`}>
                            <span className="color-token-label">
                              <strong>{label}</strong>
                              <small>{metadata?.description}</small>
                            </span>
                            <span className="color-token-input">
                              <ColorPicker label={label} value={toPickerHex(value)}
                                onChange={(next) => updateColorToken(colorPaletteName, key, next)} />
                              <ColorHexInput
                                value={value}
                                label={label}
                                onChange={(next) => updateColorToken(colorPaletteName, key, next)}
                              />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </>
            )}

            {tab === 'data' && (
              <>
                <header className="settings-page-heading">
                  <h2>Backups</h2>
                  <p>Export or import chats, providers, and preferences.</p>
                </header>
                <div className="settings-backup-illustration" aria-hidden="true">
                  <Database size={53} weight="duotone" />
                  <span>
                    <Check size={16} weight="bold" />
                  </span>
                </div>
                <div className="settings-backup-copy">
                  <h3>Backup categories</h3>
                  <p>
                    Importing a category replaces the corresponding data in this workspace.
                  </p>
                </div>
                <div className="settings-backup-category">
                  <span>What to export</span>
                  <ChoiceMenu
                    label="What to export"
                    value={backupCategory}
                    onChange={setBackupCategory}
                    options={[
                      { value: 'all', label: 'Everything' },
                      { value: 'chats', label: 'Chats and generated images' },
                      { value: 'providers', label: 'Providers and API keys' },
                      { value: 'preferences', label: 'Preferences only' },
                    ]}
                  />
                </div>
                <div className="settings-backup-actions">
                  <button
                    type="button"
                    className="settings-button settings-button-primary"
                    onClick={() => onExport(backupCategory)}
                  >
                    <ArrowDown size={18} />
                    Export selection
                  </button>
                  <button
                    type="button"
                    className="settings-button settings-button-secondary"
                    onClick={onImport}
                  >
                    <ArrowUp size={18} />
                    Import backup
                  </button>
                </div>
                <div className="settings-note">
                  <Info size={19} />
                  <p>
                    {account
                      ? 'You can import backups with readable credentials. The server encrypts exported credentials for restore on the same account.'
                      : 'Everything and provider exports include API keys and custom header values as readable text.'}
                  </p>
                </div>
                <div className="settings-option-row settings-backup-detail">
                  <div>
                    <strong>{account ? 'Account storage' : 'Local storage'}</strong>
                    <p>
                      {account
                        ? 'Your chats, generated images, and preferences are saved to your account. Manage live sync in Preferences.'
                        : 'Your chats, settings, and generated images are saved in this browser. Clearing browser data removes your workspace.'}
                    </p>
                    {account && <button type="button" className="settings-text-button" onClick={onSignOut}>
                      Sign out of {account}
                    </button>}
                  </div>
                </div>
                <button
                  type="button"
                  className="settings-text-button danger"
                  onClick={onDeleteAllChats}
                  disabled={!canDeleteAllChats}
                >
                  <Trash size={18} />
                  Delete all chats
                </button>
              </>
            )}
            </div>
          </div>
          <div
            className={`settings-notification ${notification ? 'has-notification' : ''}`}
            role="status"
            aria-live="polite"
          >
            <span>{notification || ''}</span>
            {notification && (
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss notification"
                onClick={onDismissNotification}
              >
                <X size={15} />
              </button>
            )}
          </div>
          <footer className="settings-footer">
            <span role={account ? 'status' : undefined}>
              <CheckCircle size={15} weight="fill" />
              {account ? cloudStatus : 'Changes saved on this device'}
            </span>
            <button
              type="button"
              className="settings-button settings-button-secondary"
              onClick={close}
            >
              Done
            </button>
          </footer>
        </section>
      </div>
    </dialog>
  );
}
