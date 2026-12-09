import { useCallback, useEffect, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ArrowClockwise, CaretDown, Check, Desktop, GearSix } from '@phosphor-icons/react';
import { agentRequest } from '../lib/agent.js';
import { accountRequest } from '../account/cloud-workspace.js';

const VISIBLE_REFRESH = 20_000;
const HIDDEN_REFRESH = 60_000;

function deviceMeta(device) {
  const parts = [device.online ? 'Online' : 'Offline'];
  if (device.fullAccess) parts.push('Full Access');
  if (device.online && Number.isFinite(device.latency)) parts.push(`${device.latency} ms`);
  if (device.busy) parts.push('Working');
  return parts.join(' · ');
}

export function useAgentDevices({ account, local, visible }) {
  const username = account?.username;
  const [devices, setDevices] = useState([]);
  const [here, setHere] = useState(null);
  const [selection, setSelection] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const own = (options) => agentRequest('/remote', { ...options, username });
  useEffect(() => {
    if (!username || !visible) return;
    const controller = new AbortController();
    let timer;
    let running = false;
    let retryAt = 0;
    async function poll() {
      if (running) return;
      running = true;
      if (document.visibilityState !== 'visible') {
        running = false;
        timer = setTimeout(poll, HIDDEN_REFRESH);
        return;
      }
      setChecking(true);
      try {
        const options = { signal: controller.signal, username };
        const [list, current] = await Promise.all([
          accountRequest('remote/devices', options),
          local ? agentRequest('/remote', options) : null,
        ]);
        if (controller.signal.aborted) return;
        setDevices(Array.isArray(list) ? list : []);
        setHere(current?.device || null);
        setError('');
        retryAt = 0;
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure.message);
          retryAt = failure.retryAt || 0;
        }
      } finally {
        running = false;
        if (!controller.signal.aborted) setChecking(false);
      }
      if (controller.signal.aborted) return;
      timer = setTimeout(poll, retryAt ? Math.max(VISIBLE_REFRESH, retryAt - Date.now()) : VISIBLE_REFRESH);
    }
    const wake = () => {
      clearTimeout(timer);
      void poll();
    };
    void poll();
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('online', wake);
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [username, local, visible, revision]);

  const selected = devices.find((item) => item.id === selection);
  const isHere = local && (!username || !selected || selected.id === here?.id);
  const active = isHere ? null : selected || devices.find((item) => item.online) || devices[0];
  const deviceKey = isHere ? 'local' : active?.id;
  const request = useCallback(async (route, options) => {
    if (!username) return agentRequest(route, options);
    const { method = 'GET', signal, data } = options || {};
    const model = (value) => value && ({ providerId: value.provider.id, model: value.model });
    const payload = route.endsWith('/prompt') ? {
      ...data, selection: model(data?.selection), classifier: model(data?.classifier),
      ...(data?.web && { web: { enabled: data.web.enabled, provider: data.web.provider } }),
    } : data;
    const send = () => isHere
      ? agentRequest(route, { method, signal, data: payload, username })
      : accountRequest('remote/invoke', {
        username, signal, method: 'POST', data: { deviceId: deviceKey, route, method, data: payload },
      });
    try {
      return await send();
    } catch (failure) {
      // One quick retry covers a dropped connection or a device that just reconnected.
      if (method !== 'GET' || failure.status || signal?.aborted) throw failure;
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (signal?.aborted) throw failure;
      return send();
    }
  }, [deviceKey, isHere, username]);
  return {
    devices, here, active, deviceKey, isHere, local, request, error, setSelection,
    linked: Boolean(username), checking, refresh,
    ready: isHere || !!active?.online,
    fullAccess: isHere || !!active?.fullAccess,
    unattended: isHere || active?.unattended === true,
    async connect(data) {
      const result = await own({ method: 'POST', data });
      setHere(result.device);
      setSelection(null);
      refresh();
    },
    async disconnect(id) {
      if (here?.id === id && local) {
        await own({ method: 'DELETE' });
        setHere(null);
      } else {
        await accountRequest(`remote/devices/${encodeURIComponent(id)}`, { username, method: 'DELETE' });
      }
      setDevices((list) => list.filter((device) => device.id !== id));
      setSelection((value) => value === id ? null : value);
      refresh();
    },
    async setUnattended(unattended) {
      const result = await own({ method: 'PATCH', data: { unattended } });
      setHere(result.device);
      refresh();
    },
  };
}

export function AgentDevicePicker({ connection, onManage }) {
  const { devices, here, local, deviceKey, active, setSelection } = connection;
  const choices = devices.filter((device) => !local || device.id !== here?.id);
  const current = local && (!deviceKey || deviceKey === 'local')
    ? { id: 'local', name: 'This computer', online: true }
    : active;
  const online = current?.online !== false;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger type="button" className="web-button agent-device-trigger"
        aria-label={`Device to run on, ${current?.name || 'no device'}`}>
        <Desktop size={17} />
        <span className="agent-device-trigger-name">{current?.name || 'No device'}</span>
        <span className="agent-device-dot" data-online={online} aria-hidden="true" />
        <CaretDown size={13} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="context-menu agent-device-menu" align="start" sideOffset={6}
          collisionPadding={10} aria-label="Device to run on">
          <DropdownMenu.Label className="agent-device-menu-label">Run Agent on</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={deviceKey || ''} onValueChange={setSelection}>
            {local && (
              <DropdownMenu.RadioItem value="local" textValue="This computer">
                <span className="agent-device-option">
                  <span className="agent-device-option-name">This computer</span>
                  <small>Local · no account needed</small>
                </span>
                <DropdownMenu.ItemIndicator><Check size={15} /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            )}
            {choices.map((device) => (
              <DropdownMenu.RadioItem key={device.id} value={device.id} textValue={device.name}>
                <span className="agent-device-option">
                  <span className="agent-device-option-name">
                    <span className="agent-device-dot" data-online={device.online} aria-hidden="true" />
                    {device.name}
                  </span>
                  <small>{deviceMeta(device)}</small>
                </span>
                <DropdownMenu.ItemIndicator><Check size={15} /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          {!choices.length && !local && (
            <p className="agent-device-menu-empty">No computers are connected to this account yet.</p>
          )}
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={onManage}><GearSix size={16} />Manage devices</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function AgentConnectionNotice({ connection, onManage }) {
  if (!connection.linked) return null;
  if (connection.error) return (
    <div className="agent-remote-note" data-tone="error" role="status">
      <span>Could not reach your account. {connection.error}</span>
      <button type="button" className="secondary-button" onClick={connection.refresh} disabled={connection.checking}>
        {connection.checking ? 'Checking…' : 'Try again'}
      </button>
    </div>
  );
  if (connection.ready) return null;
  const offline = connection.active && !connection.active.online;
  return (
    <div className="agent-remote-note" role="status">
      <span>{offline
        ? `${connection.active.name} is offline. Start Hydroxide on that computer.`
        : 'Connect a computer to run Agent tasks.'}</span>
      <button type="button" className="secondary-button" onClick={onManage}>Manage devices</button>
    </div>
  );
}

export function AgentDevicesSettings({ connection, account, local, onConnectAccount }) {
  const [name, setName] = useState('');
  const [fullAccess, setFullAccess] = useState(false);
  const [unattended, setUnattended] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function update(work) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await work(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return (
    <section className="agent-devices">
      <header className="agent-devices-head">
        <div>
          <h3>Remote devices</h3>
          <p>{account
            ? 'Run Agent tasks on a computer that stays signed in to this account.'
            : 'Connect an account to run Agent tasks on another device or from your phone.'}</p>
        </div>
        {account && (
          <button type="button" className="icon-button" onClick={connection.refresh}
            disabled={connection.checking} aria-label="Refresh devices" title="Refresh devices">
            <ArrowClockwise size={18} />
          </button>
        )}
      </header>
      {!account && onConnectAccount && (
        <button type="button" className="settings-button settings-button-secondary" onClick={onConnectAccount}>
          Connect an account
        </button>
      )}
      {account && (
        <ul className="agent-device-list">
          {connection.devices.map((device) => (
            <li className="agent-device-card" key={device.id} data-online={device.online}>
              <span className="agent-device-icon" aria-hidden="true"><Desktop size={20} /></span>
              <div className="agent-device-body">
                <strong>
                  {device.name}
                  {device.id === connection.here?.id && <span className="agent-device-badge">This computer</span>}
                </strong>
                <small>
                  <span className="agent-device-status" data-online={device.online}>
                    {device.online ? 'Online' : 'Offline'}
                  </span>
                  {device.fullAccess && ' · Full Access'}
                  {device.unattended && ' · Remote Don’t ask me'}
                  {device.online && Number.isFinite(device.latency) && ` · ${device.latency} ms`}
                  {device.busy && ' · Working'}
                </small>
              </div>
              <button type="button" className="settings-text-button" disabled={busy}
                onClick={() => update(() => connection.disconnect(device.id))}>
                Disconnect
              </button>
            </li>
          ))}
          {!connection.devices.length && (
            <li className="agent-device-empty">
              {connection.checking ? 'Checking for computers…' : 'No computers are connected yet.'}
            </li>
          )}
        </ul>
      )}
      {account && local && connection.here && (
        <label className="agent-checkbox">
          <input type="checkbox" checked={connection.here.unattended === true} disabled={busy}
            onChange={(event) => {
              const next = event.target.checked;
              void update(() => connection.setUnattended(next));
            }} />
          Allow remote Don’t ask me on this computer
        </label>
      )}
      {account && local && !connection.here && (
        <form className="agent-device-form" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void update(() => connection.connect({ name, fullAccess, unattended }));
        }}>
          <label className="settings-field"><span>Computer name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} placeholder="My desktop" />
          </label>
          <label className="agent-checkbox"><input type="checkbox" checked={fullAccess} onChange={(event) => setFullAccess(event.target.checked)} />
            Allow remote Full Access conversations
          </label>
          <label className="agent-checkbox"><input type="checkbox" checked={unattended} onChange={(event) => setUnattended(event.target.checked)} />
            Allow remote Don’t ask me on this computer
          </label>
          <button className="settings-button settings-button-primary" disabled={!name.trim() || busy}>Connect this computer</button>
        </form>
      )}
      {(error || connection.error) && <p className="settings-message error" role="alert">{error || connection.error}</p>}
    </section>
  );
}
