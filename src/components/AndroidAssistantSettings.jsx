import { useEffect, useState } from 'react';
import { CheckCircle, Info } from '@phosphor-icons/react';

// Shown only when the Android shell exposes its assistant role bridge.
export default function AndroidAssistantSettings() {
  const bridge = typeof window === 'undefined' ? null : window.hydroxideAssistantRole;
  const [role, setRole] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bridge) return;
    let mounted = true;
    const refresh = () => {
      bridge.status().then((next) => {
        if (mounted) setRole(next);
      }).catch(() => {});
    };
    refresh();
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', refresh);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', refresh);
    };
  }, [bridge]);

  if (!bridge) return null;

  async function choose() {
    setBusy(true);
    setError('');
    try {
      if (!await bridge.request()) throw new Error('Android could not open the assistant settings.');
    } catch (failure) {
      setError(failure?.message || 'Android could not open the assistant settings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-field settings-web-key">
      <span>Android assistant</span>
      {role?.held ? (
        <p className="settings-message success"><CheckCircle size={18} /> Hydroxide is your default assistant.</p>
      ) : (
        <>
          <p className="android-assistant-copy">
            Hold the power button or use the assistant gesture to talk to Hydroxide from any app.
          </p>
          <button type="button" className="settings-button settings-button-secondary"
            onClick={choose} disabled={busy}>
            {busy ? 'Opening…' : 'Set Hydroxide as assistant'}
          </button>
          {role?.available === false && (
            <small>This device manages its assistant in system settings. Choose Hydroxide there.</small>
          )}
        </>
      )}
      {error && <p className="settings-message error" role="alert">{error}</p>}
      <div className="settings-note">
        <Info size={19} />
        <p>The assistant records your question, stops when you pause, and opens the answer in a panel. Swipe the top edge up to continue in Hydroxide.</p>
      </div>
    </section>
  );
}
