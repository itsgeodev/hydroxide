import { useEffect, useState } from 'react';
import { CaretDown, Plugs, Plus, Sparkle, Trash } from '@phosphor-icons/react';
import { normalizeMcpServers, normalizeSkills } from '../../shared/agent-extensions.js';

export function useAgentExtensions({ account, connection, workspace, setWorkspace, visible }) {
  const [servers, setServers] = useState([]);
  const [skills, setSkills] = useState([]);
  const [tools, setTools] = useState({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const accountMode = Boolean(account);
  const enabled = Boolean(visible && (accountMode || connection.ready));
  const currentServers = accountMode ? workspace?.settings?.agentMcp ?? [] : servers;
  const currentSkills = accountMode ? workspace?.settings?.agentSkills ?? [] : skills;

  useEffect(() => {
    if (!enabled || accountMode) return;
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      connection.request('/mcp', { signal: controller.signal }),
      connection.request('/skills', { signal: controller.signal }),
    ]).then(([mcp, list]) => {
      if (controller.signal.aborted) return;
      setServers(mcp.servers || []);
      setSkills(list.skills || []);
      setError('');
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [enabled, accountMode, connection.request, revision]);

  async function run(work) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await work();
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function updateAccount(patch) {
    if (typeof setWorkspace !== 'function') throw new Error('Wait for your workspace to load.');
    setWorkspace((current) => current ? ({
      ...current,
      settings: { ...current.settings, ...patch },
    }) : current);
  }

  function saveAccount(patch) {
    try {
      updateAccount(patch);
      setError('');
      setTools({});
      return Promise.resolve(true);
    } catch (failure) {
      setError(failure.message);
      return Promise.resolve(false);
    }
  }

  return {
    enabled, account: accountMode, canTest: Boolean(connection.ready),
    servers: currentServers, skills: currentSkills, tools,
    loading: accountMode ? false : loading, busy, error,
    setError, reload: () => setRevision((value) => value + 1),
    saveServers: (next) => {
      if (!accountMode) {
        return run(async () => {
          const result = await connection.request('/mcp', { method: 'PUT', data: { servers: next } });
          setServers(result.servers || []);
          setTools({});
        });
      }
      try {
        return saveAccount({ agentMcp: normalizeMcpServers(next) });
      } catch (failure) {
        setError(failure.message);
        return Promise.resolve(false);
      }
    },
    saveSkills: (next) => {
      if (!accountMode) {
        return run(async () => {
          const result = await connection.request('/skills', { method: 'PUT', data: { skills: next } });
          setSkills(result.skills || []);
        });
      }
      try {
        return saveAccount({ agentSkills: normalizeSkills(next) });
      } catch (failure) {
        setError(failure.message);
        return Promise.resolve(false);
      }
    },
    test: (server) => run(async () => {
      if (!connection.ready) throw new Error('Connect a computer to test this MCP server.');
      const result = await connection.request('/mcp/test', {
        method: 'POST', data: { id: server.id, servers: currentServers },
      });
      setTools((current) => ({ ...current, [server.id]: result.tools || [] }));
    }),
  };
}

function ErrorNote({ children }) {
  return children ? <p className="agent-error" role="alert">{children}</p> : null;
}

export function AgentExtensionsSettings({ extensions }) {
  const [serverForm, setServerForm] = useState({ name: '', url: '', headerName: 'Authorization', headerValue: '' });
  const [skillForm, setSkillForm] = useState({ name: '', description: '', instructions: '' });
  const [mcpOpen, setMcpOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);

  const updateServer = (id, patch) => extensions.saveServers(
    extensions.servers.map((server) => server.id === id ? { ...server, ...patch } : server),
  );

  return (
    <>
      <section className="agent-extension-settings settings-fold" aria-labelledby="agent-mcp-heading">
        <button type="button" className="settings-fold-toggle" aria-expanded={mcpOpen}
          aria-controls="agent-mcp-panel" onClick={() => setMcpOpen((value) => !value)}>
          <span>
            <strong id="agent-mcp-heading"><Plugs size={17} /> MCP servers</strong>
            <small>{extensions.servers.length
              ? `${extensions.servers.length} server${extensions.servers.length === 1 ? '' : 's'} · ${extensions.servers.filter((server) => server.enabled).length} enabled`
              : 'No servers yet'}</small>
          </span>
          <CaretDown className="settings-fold-caret" size={17} aria-hidden="true" />
        </button>
        <div className="settings-fold-panel" id="agent-mcp-panel" hidden={!mcpOpen}>
        <p className="settings-fold-description">{extensions.account
          ? 'Shared with every computer on your account. Each server runs on the computer that executes the task.'
          : 'Connect HTTP MCP servers to give the agent their tools. Each MCP action follows the approval mode.'}</p>
        {extensions.account && (
          <p className="agent-extension-url">
            {extensions.canTest
              ? 'Saved to your account. Every connected computer uses this list.'
              : 'Saved to your account. Connect a computer to test or run these servers.'}
          </p>
        )}
        {extensions.loading && !extensions.servers.length && <p role="status">Opening MCP settings…</p>}
        {extensions.servers.map((server) => (
          <div className="settings-option-row agent-extension-row" key={server.id}>
            <div>
              <strong>{server.name}</strong>
              <p className="agent-extension-url">{server.url}</p>
              <small>
                {server.enabled ? 'Enabled' : 'Disabled'}
                {server.headers.some((header) => header.configured || header.hasValue || header.value) ? ' · Header saved' : ''}
              </small>
              {extensions.tools[server.id] && (
                <p className="agent-extension-tools">
                  {extensions.tools[server.id].length
                    ? `${extensions.tools[server.id].length} tools: ${extensions.tools[server.id].slice(0, 8).map((tool) => tool.name).join(', ')}`
                    : 'This server reported no tools.'}
                </p>
              )}
            </div>
            <div className="agent-extension-actions">
              <button type="button" className="settings-text-button" disabled={extensions.busy || !extensions.canTest}
                title={extensions.canTest ? undefined : 'Connect a computer to test this server.'}
                onClick={() => extensions.test(server)}>Test</button>
              <button type="button" className="settings-text-button" disabled={extensions.busy}
                onClick={() => updateServer(server.id, { enabled: !server.enabled })}>
                {server.enabled ? 'Disable' : 'Enable'}
              </button>
              <button type="button" className="settings-text-button danger" disabled={extensions.busy}
                aria-label={`Remove ${server.name}`} title={`Remove ${server.name}`}
                onClick={() => extensions.saveServers(extensions.servers.filter((item) => item.id !== server.id))}>
                <Trash size={16} />
              </button>
            </div>
          </div>
        ))}
        <form className="agent-extension-form" onSubmit={async (event) => {
          event.preventDefault();
          const name = serverForm.name.trim();
          const url = serverForm.url.trim();
          if (!name || !url) return;
          const headers = serverForm.headerValue.trim() ? [{
            name: serverForm.headerName.trim() || 'Authorization',
            value: serverForm.headerValue.trim(),
          }] : [];
          const saved = await extensions.saveServers([
            ...extensions.servers,
            { name, url, headers, enabled: true },
          ]);
          if (saved) setServerForm({ name: '', url: '', headerName: 'Authorization', headerValue: '' });
        }}>
          <label className="settings-field"><span>Server name</span>
            <input value={serverForm.name} maxLength={40} placeholder="My MCP server"
              onChange={(event) => setServerForm({ ...serverForm, name: event.target.value })} />
          </label>
          <label className="settings-field"><span>Server URL</span>
            <input value={serverForm.url} maxLength={2000} spellCheck={false} placeholder="https://mcp.example.com/mcp"
              onChange={(event) => setServerForm({ ...serverForm, url: event.target.value })} />
          </label>
          <div className="agent-extension-header-fields">
            <label className="settings-field"><span>Header name</span>
              <input value={serverForm.headerName} maxLength={80} spellCheck={false} placeholder="Authorization"
                onChange={(event) => setServerForm({ ...serverForm, headerName: event.target.value })} />
            </label>
            <label className="settings-field"><span>Header value</span>
              <input type="password" autoComplete="off" value={serverForm.headerValue} maxLength={4000}
                placeholder="Bearer …"
                onChange={(event) => setServerForm({ ...serverForm, headerValue: event.target.value })} />
            </label>
          </div>
          <button className="settings-button settings-button-secondary" disabled={extensions.busy || !serverForm.name.trim() || !serverForm.url.trim()}>
            <Plus size={16} /> Add MCP server
          </button>
        </form>
        </div>
      </section>

      <section className="agent-extension-settings settings-fold" aria-labelledby="agent-skills-heading">
        <button type="button" className="settings-fold-toggle" aria-expanded={skillsOpen}
          aria-controls="agent-skills-panel" onClick={() => setSkillsOpen((value) => !value)}>
          <span>
            <strong id="agent-skills-heading"><Sparkle size={17} /> Skills</strong>
            <small>{extensions.skills.length
              ? `${extensions.skills.length} skill${extensions.skills.length === 1 ? '' : 's'} · ${extensions.skills.filter((skill) => skill.enabled).length} enabled`
              : 'No skills yet'}</small>
          </span>
          <CaretDown className="settings-fold-caret" size={17} aria-hidden="true" />
        </button>
        <div className="settings-fold-panel" id="agent-skills-panel" hidden={!skillsOpen}>
        <p className="settings-fold-description">{extensions.account
          ? 'Shared with every computer on your account. The agent loads the full text when the work needs it.'
          : 'Save reusable instructions. The agent sees each name and description, then loads the full text when the work needs it.'}</p>
        {extensions.skills.map((skill) => (
          <div className="settings-option-row agent-extension-row" key={skill.id}>
            <div>
              <strong>{skill.name}</strong>
              {skill.description && <p>{skill.description}</p>}
              <small>{skill.enabled ? 'Enabled' : 'Disabled'} · {skill.instructions.length.toLocaleString()} characters</small>
              <details className="agent-extension-instructions">
                <summary>Instructions</summary>
                <pre>{skill.instructions}</pre>
              </details>
            </div>
            <div className="agent-extension-actions">
              <button type="button" className="settings-text-button" disabled={extensions.busy}
                onClick={() => extensions.saveSkills(extensions.skills.map((item) =>
                  item.id === skill.id ? { ...item, enabled: !item.enabled } : item))}>
                {skill.enabled ? 'Disable' : 'Enable'}
              </button>
              <button type="button" className="settings-text-button danger" disabled={extensions.busy}
                aria-label={`Remove ${skill.name}`} title={`Remove ${skill.name}`}
                onClick={() => extensions.saveSkills(extensions.skills.filter((item) => item.id !== skill.id))}>
                <Trash size={16} />
              </button>
            </div>
          </div>
        ))}
        <form className="agent-extension-form" onSubmit={async (event) => {
          event.preventDefault();
          const name = skillForm.name.trim();
          if (!name) return;
          const saved = await extensions.saveSkills([
            ...extensions.skills,
            { name, description: skillForm.description.trim(), instructions: skillForm.instructions, enabled: true },
          ]);
          if (saved) setSkillForm({ name: '', description: '', instructions: '' });
        }}>
          <label className="settings-field"><span>Skill name</span>
            <input value={skillForm.name} maxLength={60} placeholder="Review a release"
              onChange={(event) => setSkillForm({ ...skillForm, name: event.target.value })} />
          </label>
          <label className="settings-field"><span>Short description</span>
            <input value={skillForm.description} maxLength={300} placeholder="What this skill is for"
              onChange={(event) => setSkillForm({ ...skillForm, description: event.target.value })} />
          </label>
          <label className="settings-field"><span>Instructions</span>
            <textarea value={skillForm.instructions} maxLength={40000} rows={5}
              placeholder="Steps, checks, and conventions the agent must follow."
              onChange={(event) => setSkillForm({ ...skillForm, instructions: event.target.value })} />
          </label>
          <button className="settings-button settings-button-secondary" disabled={extensions.busy || !skillForm.name.trim()}>
            <Plus size={16} /> Add skill
          </button>
        </form>
        </div>
      </section>
      <ErrorNote>{extensions.error}</ErrorNote>
    </>
  );
}
