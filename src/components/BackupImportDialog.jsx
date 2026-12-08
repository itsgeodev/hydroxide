import { useRef, useState } from 'react';
import AppDialog from './AppDialog.jsx';

export default function BackupImportDialog({ onFile, onClose }) {
  const input = useRef(null);
  const [text, setText] = useState('');
  return (
    <AppDialog title="Import backup" onClose={onClose}>
      <div className="backup-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault();
        const file = event.dataTransfer.files[0];
        if (file) onFile(file);
      }}>
        <span>Drop a Hydroxide backup here or choose a file.</span>
        <button type="button" className="secondary-button" onClick={() => input.current.click()}>Choose file</button>
        <input ref={input} type="file" hidden accept=".json,application/json" onChange={(event) => {
          const file = event.currentTarget.files[0];
          if (file) onFile(file);
        }} />
      </div>
      <form className="backup-paste" onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) onFile(new File([text], 'backup.json', { type: 'application/json' }));
      }}>
        <label className="settings-field">
          <span>Or paste backup JSON</span>
          <textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} spellCheck={false} />
        </label>
        <button className="primary-button" disabled={!text.trim()}>Read backup</button>
      </form>
    </AppDialog>
  );
}
