import { useState } from 'react';

export default function StoredSecret({ id, label, configured, onSave, limit = 10000 }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(clear) {
    setBusy(true);
    setError('');
    try {
      await onSave(clear ? '' : draft, clear);
      setDraft('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="stored-secret">
        <input id={id} type="password" value={draft} aria-label={label} autoComplete="off"
          placeholder={configured ? 'Saved on server' : 'Enter a value'}
          maxLength={limit} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
        <button className="settings-button settings-button-secondary" type="button"
          disabled={busy || !draft.trim()} onClick={() => save(false)}>Save</button>
        {configured && <button className="settings-text-button danger" type="button"
          disabled={busy} onClick={() => save(true)}>Clear</button>}
      </div>
      {error && <small className="settings-field-error" role="alert">{error}</small>}
    </>
  );
}
