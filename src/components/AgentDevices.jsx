import { useCallback, useEffect, useState } from 'react';
import { Desktop } from '@phosphor-icons/react';
import { agentRequest } from '../lib/agent.js';
import { accountRequest } from '../account/cloud-workspace.js';
import ChoiceMenu from './ChoiceMenu.jsx';

export function useAgentDevices({ account, local, visible }) {
  const username = account?.username;
  const [devices, setDevices] = useState([]);
  const [here, setHere] = useState(null);
  const [selection, setSelection] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const refresh = () => setRevision((value) => value + 1);
  const own = (options) => agentRequest('/remote', { ...options, username });
  useEffect(() => {
    if (!username || !visible) return;
    const controller = new AbortController();
    let timer;
    let delay = 0;
    async function poll() {
      if (document.visibilityState !== 'visible') {
        timer = setTimeout(poll, 30_000);
        return;
      }
      try {
        const options = { signal: controller.signal, username };
        const [list, current] = await Promise.all([
          accountRequest('remote/devices', options),
          local ? agentRequest('/remote', options) : null,
        ]);
        if (controller.signal.aborted) return;
        setDevices(list);
        setHere(current?.device || null);
        setError('');
        delay = 30_000;
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
        delay = Math.max(60_000, (failure.retryAt || 0) - Date.now());
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, delay);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [username, local, visible, revision]);

  const selected = devices.find((item) => item.id === selection);
  const isHere = local && (!username || !selected || selected.id === here?.id);
  const active = isHere ? null : selected || devices.find((item) => item.online) || devices[0];
  const deviceKey = isHere ? 'local' : active?.id;
  const request = useCallback((route, options) => {
    if (!username) return agentRequest(route, options);
    const { method = 'GET', signal, data } = options || {};
    const model = (value) => value && ({ providerId: value.provider.id, model: value.model });
    const payload = route.endsWith('/prompt') ? {
      ...data, selection: model(data?.selection), classifier: model(data?.classifier),
      ...(data?.web && { web: { enabled: data.web.enabled, provider: data.web.provider } }),
    } : data;
    if (isHere) return agentRequest(route, { method, signal, data: payload, username });
    return accountRequest('remote/invoke', {
      username, signal, method: 'POST', data: { deviceId: deviceKey, route, method, data: payload },
    });
  }, [deviceKey, isHere, username]);
  return {
    devices, here, active, deviceKey, isHere, local, request, error, setSelection,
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

export function AgentDevicePicker({ connection }) {
  const choices = connection.devices.filter((device) => !connection.local || device.id !== connection.here?.id);
  return (
    <ChoiceMenu label="Device to run on" icon={Desktop} className="web-button"
      value={connection.deviceKey} placeholder="Choose a device" disabled={!connection.local && !choices.length}
      options={[
        ...(connection.local ? [{ value: 'local', label: 'This computer' }] : []),
        ...choices.map(({ id, name, online }) => ({ value: id, label: name + (online ? '' : ' (offline)') })),
      ]}
      onChange={connection.setSelection} />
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
    <section className="agent-device-settings">
      <div className="settings-section-title"><div>
        <h3>Remote devices</h3>
        <p>{account
          ? 'Start Hydroxide on a connected computer to run its Agent from this account.'
          : 'Connect an account to run Agent tasks on another device or from your phone.'}</p>
      </div></div>
      {!account && onConnectAccount && <button type="button" className="settings-button settings-button-secondary" onClick={onConnectAccount}>
        Connect an account
      </button>}
      {account && connection.devices.map((device) => (
        <div className="settings-option-row" key={device.id}>
          <span><strong>{device.name}{device.id === connection.here?.id ? ' (this computer)' : ''}</strong>
            <small>{device.online ? 'Online' : 'Offline'}{device.fullAccess ? ' · Full Access' : ''}</small></span>
          <button type="button" className="settings-text-button" disabled={busy}
            onClick={() => update(() => connection.disconnect(device.id))}>Disconnect</button>
        </div>
      ))}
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
