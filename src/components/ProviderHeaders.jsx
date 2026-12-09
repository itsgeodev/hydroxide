import { useId, useState } from 'react';
import { CaretDown, Eye, EyeSlash, Plus, X } from '@phosphor-icons/react';
import { accounts } from '#workspace-edition';

const StoredSecret = accounts?.StoredSecret;

function HeaderRow({ header, index, onChange, onRemove, onSaveValue }) {
  const [visible, setVisible] = useState(false);
  const rowId = useId();
  return (
    <div className={`provider-header-row ${header.enabled === false ? 'disabled' : ''}`}>
      <input
        type="checkbox"
        checked={header.enabled !== false}
        onChange={(event) => onChange({ ...header, enabled: event.target.checked })}
        aria-label={`Enable header ${index + 1}`}
      />
      <label className="settings-field">
        <span>Name</span>
        <input
          value={header.name}
          onChange={(event) => onChange({ ...header, name: event.target.value })}
          placeholder="X-Custom-Header"
          aria-label={`Header name ${index + 1}`}
          autoComplete="off"
          spellCheck={false}
          maxLength={256}
        />
      </label>
      <div className="settings-field">
        <label htmlFor={rowId}>Value</label>
        {StoredSecret && onSaveValue ? <StoredSecret
          id={rowId}
          label={`Header value ${index + 1}`}
          configured={header.hasValue}
          limit={8192}
          onSave={(value, clear) => onSaveValue(header.id, value, clear)}
        /> : <div className="settings-secret">
          <input
            id={rowId}
            type={visible ? 'text' : 'password'}
            value={header.value}
            onChange={(event) => onChange({ ...header, value: event.target.value })}
            placeholder="Header value"
            aria-label={`Header value ${index + 1}`}
            autoComplete="off"
            spellCheck={false}
            maxLength={8192}
          />
          <button
            type="button"
            onClick={() => setVisible((value) => !value)}
            aria-label={`${visible ? 'Hide' : 'Show'} header value ${index + 1}`}
          >
            {visible ? <EyeSlash size={16} /> : <Eye size={16} />}
          </button>
        </div>}
      </div>
      <button
        type="button"
        className="provider-model-remove"
        onClick={onRemove}
        aria-label={`Remove header ${index + 1}`}
        title="Remove header"
      >
        <X size={15} />
      </button>
    </div>
  );
}

export default function ProviderHeaders({ headers = [], onChange, onSaveValue, collapsible = false }) {
  const titleId = useId();
  const panelId = useId();
  const [open, setOpen] = useState(!collapsible);
  const addHeader = () => onChange([
    ...headers,
    { id: crypto.randomUUID(), name: '', value: '', enabled: true },
  ]);
  const addButton = (
    <button
      type="button"
      className="settings-button settings-button-secondary"
      onClick={addHeader}
      disabled={headers.length >= 50}
    >
      <Plus size={16} />
      Add header
    </button>
  );
  const list = headers.length ? (
    <div className="provider-header-list">
      {headers.map((header, index) => (
        <HeaderRow
          key={header.id || index}
          header={header}
          onSaveValue={onSaveValue}
          index={index}
          onChange={(next) => onChange(headers.map((entry, i) => (i === index ? next : entry)))}
          onRemove={() => onChange(headers.filter((_, i) => i !== index))}
        />
      ))}
    </div>
  ) : collapsible ? null : (
    <p className="provider-headers-empty">
      Add headers for your gateway, authentication, or provider-specific options.
    </p>
  );

  if (collapsible) {
    return (
      <section className="provider-headers-section settings-fold" aria-labelledby={titleId}>
        <button
          type="button"
          className="settings-fold-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <span>
            <strong id={titleId}>Custom headers</strong>
            <small>
              {headers.length
                ? `${headers.length} header${headers.length === 1 ? '' : 's'}`
                : 'No headers yet'}
            </small>
          </span>
          <CaretDown className="settings-fold-caret" size={17} aria-hidden="true" />
        </button>
        <div id={panelId} className="settings-fold-panel" hidden={!open}>
          <p className="settings-fold-description">
            Sent with model discovery, chat, and automatic titles. Matching names override default
            headers.
          </p>
          <div className="settings-fold-actions">{addButton}</div>
          {list}
        </div>
      </section>
    );
  }

  return (
    <section className="provider-headers-section" aria-labelledby={titleId}>
      <div className="settings-section-title">
        <div>
          <h3 id={titleId}>Custom headers</h3>
          <p>
            Sent with model discovery, chat, and automatic titles. Matching names override default
            headers.
          </p>
        </div>
        {addButton}
      </div>
      {list}
    </section>
  );
}
