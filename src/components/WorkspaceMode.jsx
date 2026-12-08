import ChoiceMenu from './ChoiceMenu.jsx';
import '../agent.css';

const modes = [{ value: 'chat', label: 'Chat' }, { value: 'agent', label: 'Agent' }];

export default function WorkspaceMode({ value, onChange, wordmark = false }) {
  return <ChoiceMenu className={wordmark ? `workspace-mode wordmark-mode wordmark-mode-${value}` : 'workspace-mode'} label="Workspace mode"
    value={value} options={modes} onChange={onChange} showCaret={!wordmark} />;
}
