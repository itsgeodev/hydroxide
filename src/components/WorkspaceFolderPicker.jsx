import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, CaretRight, FolderSimple, FolderSimplePlus, House } from '@phosphor-icons/react';
import { agentRequest } from '../lib/agent.js';
import AppDialog from './AppDialog.jsx';

export default function WorkspaceFolderPicker({ initialPath, onClose, onChoose }) {
  const [folder, setFolder] = useState(null);
  const [path, setPath] = useState(initialPath || '');
  const [folderName, setFolderName] = useState(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const pending = loading || adding;
  const currentFolder = folder && path.trim() === folder.path;

  async function browse(target) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    setFolderName(null);
    try {
      const query = target ? '?' + new URLSearchParams({ path: target }) : '';
      const next = await agentRequest('/folders' + query, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setFolder(next);
      setPath(next.path);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void browse(initialPath);
    return () => request.current?.abort();
  }, [initialPath]);

  async function choose(name) {
    if (!currentFolder || pending) return;
    setAdding(true);
    setError('');
    try {
      const project = await agentRequest('/projects', {
        method: 'POST', data: { directory: folder.path, folderName: name },
      });
      onChoose(project);
    } catch (failure) {
      setError(failure.message);
      setAdding(false);
    }
  }

  return (
    <AppDialog title="Choose a workspace folder" onClose={onClose} className="workspace-folder-dialog">
      <nav className="folder-places" aria-label="Folder shortcuts">
        <button type="button" className="secondary-button" onClick={() => browse()} disabled={adding}>
          <House size={16} /> Home
        </button>
        {folder?.locations.filter((place) => place.name !== 'Home').map((place) => (
          <button type="button" className="secondary-button" key={place.name}
            onClick={() => browse(place.path)} disabled={adding}>{place.name}</button>
        ))}
      </nav>
      <form className="folder-path" onSubmit={(event) => { event.preventDefault(); void browse(path.trim()); }}>
        <button className="icon-button" type="button" aria-label="Parent folder" title="Parent folder"
          onClick={() => browse(folder.parent)} disabled={pending || !folder?.parent}><ArrowUp size={17} /></button>
        <input value={path} onChange={(event) => setPath(event.target.value)} aria-label="Folder path"
          placeholder="Folder path" spellCheck={false} autoComplete="off" disabled={adding} />
        <button className="icon-button" type="submit" aria-label="Go to folder" title="Go to folder" disabled={adding}>
          <ArrowRight size={17} />
        </button>
      </form>
      <ul className="folder-list" aria-label="Subfolders" aria-busy={loading}>
        {loading && <li className="folder-list-status" role="status">Opening folder…</li>}
        {!loading && folder?.directories.map((entry) => (
          <li key={entry.path}>
            <button type="button" onClick={() => browse(entry.path)} disabled={adding}>
              <FolderSimple size={19} /><span>{entry.name}</span><CaretRight size={15} />
            </button>
          </li>
        ))}
        {!loading && folder && !folder.directories.length && <li className="folder-list-status">No subfolders</li>}
      </ul>
      {error && <p className="agent-error" role="alert">{error}</p>}
      {folderName !== null ? (
        <form className="folder-create" onSubmit={(event) => {
          event.preventDefault();
          if (folderName.trim()) void choose(folderName);
        }}>
          <input value={folderName} onChange={(event) => setFolderName(event.target.value)}
            aria-label="New folder name" placeholder="New folder name" maxLength={140} autoFocus disabled={adding} />
          <button type="button" className="secondary-button" onClick={() => setFolderName(null)} disabled={adding}>Cancel</button>
          <button className="primary-button" disabled={pending || !currentFolder || !folderName.trim()}>
            {adding ? 'Creating…' : 'Create and use'}
          </button>
        </form>
      ) : (
        <div className="folder-actions">
          <button type="button" className="secondary-button" onClick={() => setFolderName('')} disabled={pending || !currentFolder}>
            <FolderSimplePlus size={17} /> New folder
          </button>
          <button type="button" className="primary-button" onClick={() => choose()} disabled={pending || !currentFolder || !folder.parent}>
            {adding ? 'Adding workspace…' : 'Use this folder'}
          </button>
        </div>
      )}
    </AppDialog>
  );
}
