import { useEffect, useState } from 'react';
import App from '../App.jsx';
import brandMark from '../assets/hydroxide.svg';
import { accountRequest } from './cloud-workspace.js';
import '../account.css';

const accountPreference = 'hydroxide.local-account';

export default function AccountGate() {
  const [mode, setMode] = useState(import.meta.env.DEV ? 'local' : 'loading');
  const [account, setAccount] = useState(null);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [localSignIn, setLocalSignIn] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function load() {
      let local = import.meta.env.DEV;
      try {
        const response = await fetch('/api/health');
        if (!response.ok) throw new Error();
        const health = await response.json();
        local = !health.cloud;
        if (!health.cloud && (!health.remoteAgent || localStorage.getItem(accountPreference) !== 'on')) {
          if (mounted) setMode(health.remoteAgent ? 'local' : 'standalone');
          return;
        }
        const session = await accountRequest('session').catch((failure) => {
          if (failure.status !== 401) throw failure;
          return null;
        });
        if (mounted) {
          setAccount(session);
          setMode(health.cloud ? 'cloud' : 'local');
        }
      } catch (failure) {
        if (mounted) {
          if (!local && failure.status === 503) setError(failure.message);
          setMode(local ? 'local' : 'unreachable');
        }
      }
    }
    load();
    return () => { mounted = false; };
  }, [retry]);

  async function authenticate(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const username = form.get('username').trim();
    const password = form.get('password');
    if (username.length < 3 || !password) {
      setError(username.length < 3 ? 'Enter a username with at least 3 characters.' : 'Enter your password.');
      element.elements.namedItem(username.length < 3 ? 'username' : 'password')?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const connected = await accountRequest(register ? 'signup' : 'login', {
        method: 'POST', data: { username, password },
      });
      if (mode === 'local') localStorage.setItem(accountPreference, 'on');
      setLocalSignIn(false);
      setAccount(connected);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (account) return <App key={account.username} account={account} onSignOut={() => {
    localStorage.removeItem(accountPreference);
    setAccount(null);
  }} />;
  if (mode === 'standalone' || (mode === 'local' && !localSignIn))
    return <App onConnectAccount={mode === 'local' ? () => { setError(''); setLocalSignIn(true); } : undefined} />;

  return (
    <main className="account-gate">
      <section aria-labelledby="account-title" className="account-card">
        <div className="account-wordmark"><img src={brandMark} alt="" /> Hydroxide Chat</div>
        {mode === 'loading' && <h1 id="account-title">Connecting…</h1>}
        {mode === 'unreachable' && <>
          <h1 id="account-title">Couldn’t connect</h1>
          {error && <p className="settings-message error" role="alert">{error}</p>}
          <button type="button" className="settings-button settings-button-primary" onClick={() => {
            setError('');
            setMode('loading');
            setRetry((count) => count + 1);
          }}>Try again</button>
        </>}
        {(mode === 'cloud' || localSignIn) && <>
          <h1 id="account-title">{register ? 'Create an account' : 'Sign in'}</h1>
          <p>Continue your conversations on any device.</p>
          <form onSubmit={authenticate} noValidate>
            <label className="settings-field">
              <span>Username</span>
              <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={32} required />
            </label>
            <label className="settings-field">
              <span>Password</span>
              <input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required />
              {register && <small>Password reset is unavailable.</small>}
            </label>
            {error && <p className="settings-message error" role="alert">{error}</p>}
            <button className="settings-button settings-button-primary" disabled={busy}>
              {busy ? 'Connecting…' : register ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <button className="settings-text-button" type="button" disabled={busy} onClick={() => {
            setRegister(!register);
            setError('');
          }}>
            {register ? 'Already have an account? Sign in' : 'Create an account'}
          </button>
          {localSignIn && <button type="button" className="settings-text-button" disabled={busy}
            onClick={() => setLocalSignIn(false)}>Continue locally</button>}
        </>}
      </section>
    </main>
  );
}
