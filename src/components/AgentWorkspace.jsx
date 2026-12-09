import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { FolderSimple, Pause, Plus, ShieldCheck, Terminal } from '@phosphor-icons/react';
import { FULL_ACCESS_WORKSPACE } from '../../shared/agent-workspaces.js';
import { enabledModels } from '../../shared/model-capabilities.js';
import { agentPreference, groupAgentMessages } from '../lib/agent.js';
import { inferIcon } from '../lib/providers.jsx';
import AppDialog from './AppDialog.jsx';
import ChoiceMenu from './ChoiceMenu.jsx';
import Message from './Message.jsx';
import { AgentOrbit } from './AgentLaunch.jsx';

const WorkspaceFolderPicker = lazy(() => import('./WorkspaceFolderPicker.jsx'));
const Markdown = lazy(() => import('./Markdown.jsx'));

function ToolPart({ part }) {
  const { state, tool } = part;
  if (!state) return null;
  const details = state.output || state.error || state.input?.command;
  return (
    <details className="agent-tool" data-running={state.status === 'running'}>
      <summary><Terminal size={16} /><span>{state.title || tool}</span><small>{state.status}</small></summary>
      {details ? <pre>{String(details).slice(0, 24_000)}</pre> : <p>{tool}</p>}
    </details>
  );
}

function modelIdentity(model) {
  const id = model?.id || model?.modelId;
  return {
    model: model?.name?.trim() || id || 'Agent',
    icon: model?.icon || inferIcon(id, model?.provider?.icon),
  };
}

function AgentMessage({ message, model, streaming, fresh, effects, onToast }) {
  const [liveAnswer] = useState(() => streaming || fresh);
  const { info, parts } = message;
  const text = (type) => parts.filter((part) => part.type === type && !part.synthetic).map((part) => part.text).filter(Boolean).join('\n\n');
  const content = text('text');
  const reasoning = text('reasoning');
  const tools = parts.filter((part) => part.type === 'tool');
  if (!streaming && !content && !reasoning && !tools.length && !info.interrupted) return null;
  return (
    <Message message={{ role: info.role, content, reasoning, ...modelIdentity(info.model || model), interrupted: info.interrupted }} streaming={streaming}
      showStreamingStatus={!tools.length && !content} thinkingDecoration={effects && <AgentOrbit />}
      effects={effects} onToast={onToast}
      renderContent={info.role === 'assistant' ? (onVisibleText) => parts.map((part) => {
        if (part.type === 'tool') return <ToolPart key={part.id} part={part} />;
        if (part.type !== 'text' || part.synthetic || !part.text) return null;
        return (
          <div key={part.id} className={`markdown${liveAnswer && effects ? ' agent-answer-reveal' : ''}`} dir="auto">
            <Suspense fallback={<p>{part.text}</p>}>
              <Markdown streaming={streaming && part === parts.at(-1)} animateWords={effects} onVisibleText={onVisibleText}>{part.text}</Markdown>
            </Suspense>
          </div>
        );
      }) : undefined} />
  );
}

function Approval({ request, runAction, route, working }) {
  const title = { terminal: 'Run a terminal command', edit: 'Change files', external_directory: 'Read outside the workspace', mcp: 'Run an MCP tool' }[request.permission] || request.permission;
  const detail = request.permission === 'mcp'
    ? [request.metadata?.command, request.metadata?.arguments].filter(Boolean).join('\n\n')
    : request.metadata?.command || request.metadata?.diff || request.patterns?.join('\n');
  const reply = (value) => runAction(route + '/approval/' + request.id, { reply: value });
  return (
    <section className="agent-review" aria-label="Action approval">
      <h3><ShieldCheck size={18} />{title}</h3>
      {request.metadata?.filepath && <p>{request.metadata.filepath}</p>}
      {request.metadata?.workdir && <p>{request.metadata.workdir}</p>}
      {detail && <pre tabIndex={0}>{detail}</pre>}
      {request.checking ? <p role="status">Screening with the classifier…</p> : request.reason && <p>{request.reason}</p>}
      <div className="agent-review-actions">
        <button className="secondary-button" type="button" disabled={working || request.checking} onClick={() => reply('reject')}>Deny</button>
        <button className="primary-button" type="button" disabled={working || request.checking} onClick={() => reply('once')}>Approve once</button>
      </div>
    </section>
  );
}

function Question({ request, route, runAction }) {
  const action = route + '/question/' + request.id;
  return (
    <form className="agent-review" onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const answers = request.questions.map((_, index) => {
        const custom = fields.get('custom-' + index)?.trim();
        return custom ? [custom] : fields.getAll('question-' + index);
      });
      runAction(action, { answers });
    }}>
      {request.questions.map((question, index) => (
        <fieldset className="agent-question" key={index}>
          <legend>{question.question}</legend>
          {question.options.map((option) => (
            <label key={option.label} className="agent-checkbox">
              <input type={question.multiple ? 'checkbox' : 'radio'} name={'question-' + index} value={option.label} />
              <span>{option.label}{option.description && <small>{option.description}</small>}</span>
            </label>
          ))}
          {question.custom !== false && <label className="settings-field">
            <span>Your own answer</span>
            <input name={'custom-' + index} maxLength={1500} />
          </label>}
        </fieldset>
      ))}
      <div className="agent-review-actions">
        <button type="button" className="secondary-button" onClick={() => runAction(action, {})}>Dismiss</button>
        <button className="primary-button">Submit answers</button>
      </div>
    </form>
  );
}

function Changes({ route, request, onClose }) {
  const [changes, setChanges] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request(route + '/changes', { signal: controller.signal }).then(setChanges).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [route, request]);
  return (
    <AppDialog title="Session changes" onClose={onClose}>
      {error && <p role="alert" className="agent-error">{error}</p>}
      {!changes && !error && <p role="status">Loading changes…</p>}
      {changes?.length === 0 && <p>No recorded changes in this session.</p>}
      {changes?.map((change) => (
        <details className="agent-tool" key={change.file}>
          <summary><span>{change.file}</span><small>+{change.additions} −{change.deletions}</small></summary>
          <div className="agent-diff">
            {change.before && <section><strong>Before</strong><pre>{change.before.slice(0, 24000)}</pre></section>}
            {change.after && <section><strong>After</strong><pre>{change.after.slice(0, 24000)}</pre></section>}
          </div>
        </details>
      ))}
    </AppDialog>
  );
}

export function useAgentWorkspace({ visible, providers, classifier, fallbackModel, scroll, nearBottom, confirm, onSettings, onLaunch, connection, beforeRun, web }) {
  const { deviceKey, request, isHere, fullAccess: allowFullAccess } = connection;
  const [stateKey, setStateKey] = useState(deviceKey);
  const switching = stateKey !== deviceKey;
  const enabled = visible && connection.ready && !switching;
  const projectPreference = deviceKey === 'local' ? 'project' : `project.${deviceKey}`;
  const [projects, setProjects] = useState(null);
  const [projectId, setProjectId] = useState(() => agentPreference('project') || FULL_ACCESS_WORKSPACE);
  const [sessionId, setSessionId] = useState(null);
  const [draftModel, setDraftModel] = useState(() => agentPreference('model'));
  const [mode, setMode] = useState('ask');
  const [sessions, setSessions] = useState([]);
  const [state, setState] = useState(null);
  const [history, setHistory] = useState(null);
  const [draft, setDraft] = useState('');
  const [revision, setRevision] = useState(0);
  const [working, setWorking] = useState(false);
  const [localPrompt, setLocalPrompt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [dialog, setDialog] = useState(null);
  const selectionVersion = useRef(0);
  const project = projects?.find((item) => item.id === projectId) || (!allowFullAccess ? projects?.[0] : null);
  const fullAccess = !!deviceKey && !switching && allowFullAccess && !project &&
    (projectId === FULL_ACCESS_WORKSPACE || projects !== null);
  const scopeId = project?.id || (fullAccess ? FULL_ACCESS_WORKSPACE : null);
  const sessionsRoute = !switching && scopeId && '/projects/' + scopeId + '/sessions';
  const route = sessionId && sessionsRoute && sessionsRoute + '/' + sessionId;
  const snapshot = state?.session?.id === sessionId ? state : null;
  const before = history ? history.before : snapshot?.before;
  const messages = [...new Map([
    ...(history?.messages || []), ...(snapshot?.messages || []),
  ].map((item) => [item.info.id, item])).values()];
  const session = sessions.find((item) => item.id === sessionId) || snapshot?.session;
  const busy = Boolean(snapshot?.busy ?? session?.busy);
  const starting = !!localPrompt && (!snapshot || snapshot.messages.at(-1)?.info.id === localPrompt.after);
  const models = enabledModels(providers);
  const matching = (value) => models.find((item) => item.id === value?.modelId && item.provider.id === value?.providerId);
  const model = session?.model ? matching(session.model) : matching(draftModel) || matching(fallbackModel);
  const screen = matching(classifier);
  const update = () => setRevision((value) => value + 1);

  useEffect(() => {
    setStateKey(deviceKey);
    setProjectId(agentPreference(projectPreference) || FULL_ACCESS_WORKSPACE);
    setProjects(null);
    setSessions([]);
    setDialog(null);
    setMode('ask');
    selectSession(null);
  }, [deviceKey, projectPreference]);

  useEffect(() => {
    if (!enabled) {
      setLocalPrompt(null);
      return;
    }
    const controller = new AbortController();
    request('/projects', { signal: controller.signal }).then((items) => {
      setProjects(items);
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [enabled, request]);

  useEffect(() => {
    if (!enabled || !sessionsRoute) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    let timer;
    setLoading(true);
    async function poll() {
      if (!isHere && document.visibilityState !== 'visible') {
        timer = setTimeout(poll, 15_000);
        return;
      }
      try {
        const list = await request(sessionsRoute, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setSessions(list);
        setLoading(false);
        const delay = list.some((item) => item.busy) ? 1600 : 5500;
        timer = setTimeout(poll, isHere ? delay : 15_000);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setLoading(false);
        setError(failure.message);
        timer = setTimeout(poll, isHere ? 5500 : Math.max(30_000, (failure.retryAt || 0) - Date.now()));
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, sessionsRoute, revision, request, isHere]);

  useEffect(() => {
    if (!enabled || !route) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      if (!isHere && document.visibilityState !== 'visible') {
        timer = setTimeout(poll, 15_000);
        return;
      }
      try {
        const next = await request(route, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setState(next);
        setPollError('');
        timer = setTimeout(poll, next.busy ? (isHere ? 650 : 2500) : (isHere ? 3500 : 15_000));
      } catch (failure) {
        if (!controller.signal.aborted) {
          setPollError(failure.message);
          timer = setTimeout(poll, isHere ? 5000 : Math.max(30_000, (failure.retryAt || 0) - Date.now()));
        }
      }
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, route, revision, request, isHere]);

  useEffect(() => {
    if (visible && scroll.current && nearBottom.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [visible, starting, snapshot?.messages, snapshot?.approvals, snapshot?.questions]);

  function selectSession(id) {
    selectionVersion.current++;
    setLocalPrompt(null);
    setSessionId(id);
    setDraft('');
    setState(null);
    setHistory(null);
    setPollError('');
    setError('');
    nearBottom.current = true;
  }

  function openHome() {
    if (sessionId) selectSession(null);
    else selectionVersion.current++;
  }

  function selectProject(id) {
    if (scopeId === id) return;
    setProjectId(id);
    agentPreference(projectPreference, id);
    setSessions([]);
    selectSession(null);
    setMode('ask');
  }

  function taskPayload(text) {
    return {
      prompt: text, mode, acknowledge: mode === 'none',
      selection: { provider: model.provider, model: model.id },
      ...(web?.enabled && { web }),
      ...(mode === 'auto' && screen && { classifier: { provider: screen.provider, model: screen.id } }),
    };
  }

  async function submit(event, { steer = false } = {}) {
    event?.preventDefault();
    const text = draft.trim();
    if (!enabled || !text || working) return;
    if (!model) return onSettings('providers');
    if (mode === 'auto' && (!screen || screen === model)) return onSettings('agent');
    if (steer || (route && (busy || starting))) {
      if (!route || !busy) return;
      setWorking(true);
      setError('');
      const view = selectionVersion.current;
      try {
        if (steer) await request(route + '/steer', { method: 'POST', data: { message: text } });
        else await request(route + '/prompt', { method: 'POST', data: { ...taskPayload(text), queue: true } });
        if (view === selectionVersion.current) setDraft((current) => current === draft ? '' : current);
        update();
      } catch (failure) {
        if (view === selectionVersion.current) setError(failure.message);
      } finally {
        setWorking(false);
      }
      return;
    }
    if (!sessionsRoute || busy || starting) return;
    setWorking(true);
    setError('');
    const view = selectionVersion.current;
    nearBottom.current = true;
    setLocalPrompt({ text, after: snapshot?.messages.at(-1)?.info.id });
    onLaunch();
    let thread = sessionId;
    try {
      if (beforeRun) await beforeRun();
      if (!thread) {
        const item = await request(sessionsRoute, {
          method: 'POST', data: { model: { providerId: model.provider.id, modelId: model.id } },
        });
        thread = item.id;
        if (view === selectionVersion.current) {
          setSessionId(thread);
          setSessions((list) => [item, ...list.filter((session) => session.id !== item.id)]);
        }
      }
      await request(sessionsRoute + '/' + thread + '/prompt', {
        method: 'POST', data: taskPayload(text),
      });
      setDraft((current) => current === draft ? '' : current);
      update();
    } catch (failure) {
      if (view === selectionVersion.current) {
        setLocalPrompt(null);
        setError(failure.message);
      }
    } finally {
      setWorking(false);
    }
  }

  async function removeQueued(id) {
    if (!route || !busy) return;
    if (await runAction(route + '/queue/' + id, undefined, 'DELETE')) update();
  }

  async function runAction(path, data, method = 'POST') {
    setWorking(true);
    setError('');
    try {
      const result = await request(path, { method, data });
      update();
      return result ?? true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setWorking(false);
    }
  }

  async function loadEarlier() {
    if (!before || !route) return;
    setWorking(true);
    setError('');
    try {
      const page = await request(route + '/history?' + new URLSearchParams({ before }));
      const top = scroll.current.scrollTop;
      const height = scroll.current.scrollHeight;
      nearBottom.current = false;
      setHistory({
        before: page.before,
        messages: [...page.messages, ...(history?.messages || []), ...snapshot.messages],
      });
      requestAnimationFrame(() => {
        if (scroll.current) scroll.current.scrollTop = top + scroll.current.scrollHeight - height;
      });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setWorking(false);
    }
  }

  async function changeMode(next) {
    setError('');
    if (next === 'none' && !connection.unattended) {
      setError('Enable remote Don’t ask me in Agent settings on the selected computer.');
      return;
    }
    if (next === 'none' && !await confirm({
      title: 'Enable Don’t ask me?',
      description: fullAccess
        ? 'The agent can run commands and modify files with your operating-system permissions without asking again.'
        : 'The agent can change or delete files within the project folder without asking again.',
      action: 'Enable Don’t ask me',
    })) return;
    setMode(next);
  }

  async function deleteSession(item) {
    const accepted = await confirm({
      title: 'Delete agent conversation?',
      description: `“${item.title}” will be permanently removed from this device.`,
      action: 'Delete conversation',
    });
    if (accepted && await runAction(sessionsRoute + '/' + item.id, undefined, 'DELETE') && sessionId === item.id) {
      selectSession(null);
    }
  }

  return {
    projects: switching ? [] : projects || [], project, scopeId, fullAccess, allowFullAccess, selectProject,
    sessions: switching ? [] : sessions, sessionId: switching ? null : sessionId, selectSession, openHome,
    snapshot, before, messages, localPrompt, starting, ready: enabled && !!sessionsRoute,
    request, canAddWorkspace: isHere,
    draft, setDraft, model, mode, changeMode, busy, working, loading, dialog, setDialog, route,
    queue: switching ? [] : snapshot?.queue || [],
    steer: () => submit(undefined, { steer: true }), removeQueued,
    error: error || pollError || snapshot?.error,
    classifierNeeded: mode === 'auto' && (!screen || screen === model),
    async selectModel(value) {
      if (!route) {
        setDraftModel(value);
        agentPreference('model', value);
        return;
      }
      const item = await runAction(route, { model: value }, 'PATCH');
      if (!item) return;
      setSessions((list) => list.map((entry) => entry.id === item.id ? { ...entry, ...item } : entry));
      setState((current) => current?.session.id === item.id ? { ...current, session: item } : current);
    },
    finishProject(item) {
      setProjects((list) => [item, ...(list || []).filter((project) => project.id !== item.id)]);
      selectProject(item.id);
      if (!sessionId) setDraft(draft);
      setDialog(null);
    },
    renameSession: (id, title) => runAction(sessionsRoute + '/' + id, { title }, 'PATCH'),
    deleteSession, submit, runAction, loadEarlier,
  };
}

export function AgentProjectMenu({ agent }) {
  return (
    <div className="workspace-profile agent-project-controls">
      <ChoiceMenu label="Agent workspace" icon={FolderSimple} value={agent.scopeId || ''}
        placeholder="Opening workspace…" disabled={agent.working}
        options={[
          ...(agent.allowFullAccess ? [{ value: FULL_ACCESS_WORKSPACE, label: 'Outside a workspace' }] : []),
          ...agent.projects.map((project) => ({ value: project.id, label: project.name })),
        ]}
        onChange={agent.selectProject} />
      {agent.canAddWorkspace && <button type="button" className="icon-button" onClick={() => agent.setDialog('project')} aria-label="Add workspace">
        <Plus size={18} />
      </button>}
    </div>
  );
}

const toolLabels = {
  list: 'Browsing the workspace', read: 'Reading a file', read_many: 'Reading files', search: 'Searching the workspace',
  write: 'Writing a file', edit: 'Editing a file', remove: 'Removing a file',
  terminal: 'Running a command', terminal_batch: 'Running commands', batch: 'Running tools together',
  skill: 'Loading a skill', checklist: 'Updating the checklist',
  web_search: 'Searching the web', read_web_page: 'Reading web pages',
};

export function AgentActivity({ snapshot }) {
  const approval = snapshot?.approvals[0];
  const question = Boolean(snapshot?.questions.length);
  const waiting = question || (approval && !approval.checking);
  const last = snapshot?.messages.at(-1);
  const part = last?.info.role === 'assistant' ? last.parts.at(-1) : null;
  let label = 'Agent working';
  if (question) label = 'Waiting for your answer';
  else if (approval) label = approval.checking ? 'Reviewing the action' : 'Waiting for your approval';
  else if (part?.type === 'tool' && part.state?.status === 'running') label = toolLabels[part.tool] ||
    (part.tool?.startsWith('mcp__') ? 'Using an MCP tool' : 'Using a tool');
  if (snapshot?.queue?.length) label += ` · ${snapshot.queue.length} queued`;
  else if (part?.type === 'reasoning') label = 'Thinking';
  else if (part?.type === 'text') label = 'Writing a response';
  return (
    <span className="agent-activity">
      <span className="agent-signal" aria-hidden="true">
        {waiting ? <Pause size={13} weight="fill" /> : [4, 8, 12, 6, 10, 7, 4].map((height, index) => (
          <i key={index} style={{ height, animationDelay: `${index * 160}ms` }} />
        ))}
      </span>
      {label}
    </span>
  );
}

export function AgentTranscript({ agent, effects, onToast }) {
  const { before, snapshot, route, runAction, working, busy, starting, loadEarlier } = agent;
  const model = agent.model || snapshot?.session.model;
  const messages = groupAgentMessages(agent.messages);
  const last = messages.at(-1);
  const loadedSession = useRef(null);
  useEffect(() => {
    loadedSession.current = snapshot?.session.id;
  }, [snapshot?.session.id]);
  return (
    <>
      {before && <button type="button" className="secondary-button agent-load-earlier" onClick={loadEarlier} disabled={working}>Load earlier messages</button>}
      {messages.map((message) => (
        <AgentMessage key={message.info.id} message={message} model={model} effects={effects} onToast={onToast}
          fresh={message === last && (Boolean(agent.localPrompt) || (!!snapshot && loadedSession.current === snapshot.session.id))}
          streaming={busy && !starting && message === last && message.info.role === 'assistant'} />
      ))}
      {starting && <Message message={{ role: 'user', content: agent.localPrompt.text }} animate effects={effects} />}
      {(starting || (busy && last?.info.role !== 'assistant')) && (
        <Message message={{ role: 'assistant', ...modelIdentity(model), content: '' }} streaming
          thinkingDecoration={effects && <AgentOrbit />} effects={effects} />
      )}
      {!!snapshot?.todo?.length && <details className="agent-tool agent-todos">
        <summary><span>Task checklist</span></summary>
        <ul>{snapshot.todo.map((item, index) => <li key={item.id || index}>{item.content} <small>({item.status})</small></li>)}</ul>
      </details>}
      {snapshot?.approvals.map((request) =>
        <Approval key={request.id} request={request} route={route} runAction={runAction} working={working} />)}
      {snapshot?.questions.map((request) =>
        <Question key={request.id} request={request} route={route} runAction={runAction} />)}
    </>
  );
}

export function AgentDialogs({ agent }) {
  const close = () => agent.setDialog(null);
  if (agent.dialog === 'project') return (
    <Suspense fallback={<span className="visually-hidden" role="status">Opening folder picker…</span>}>
      <WorkspaceFolderPicker initialPath={agent.project?.directory} onClose={close} onChoose={agent.finishProject} />
    </Suspense>
  );
  if (agent.dialog === 'changes' && agent.route) return <Changes route={agent.route} request={agent.request} onClose={close} />;
  return null;
}
