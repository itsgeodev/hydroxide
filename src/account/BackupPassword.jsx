import { useEffect, useRef, useState } from 'react';

export default function BackupPassword({ onClose }) {
  const dialog = useRef(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="backup-password" aria-labelledby="backup-password-title" onCancel={(event) => {
      event.preventDefault();
      onClose(null);
    }}>
      <form noValidate onSubmit={(event) => {
        event.preventDefault();
        const password = new FormData(event.currentTarget).get('password');
        if (!password) {
          setError('Enter the backup password.');
          event.currentTarget.elements.namedItem('password')?.focus();
          return;
        }
        onClose(password);
      }}>
        <h2 id="backup-password-title">Unlock older backup</h2>
        <p>Enter the password chosen when this backup was exported.</p>
        <label className="settings-field">
          <span>Backup password</span>
          <input type="password" name="password" required autoFocus autoComplete="off"
            aria-invalid={!!error} aria-describedby={error ? 'backup-password-error' : undefined}
            onChange={() => setError('')} />
        </label>
        {error && <p id="backup-password-error" role="alert">{error}</p>}
        <div className="settings-backup-actions">
          <button className="settings-button settings-button-secondary" type="button" onClick={() => onClose(null)}>Cancel</button>
          <button className="settings-button settings-button-primary">Unlock</button>
        </div>
      </form>
    </dialog>
  );
}
