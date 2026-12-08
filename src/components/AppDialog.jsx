import { useEffect, useId, useRef } from 'react';
import { X } from '@phosphor-icons/react';

export default function AppDialog({ title, description, onClose, children, alert = false, className = '' }) {
  const dialog = useRef(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`rename-dialog app-dialog ${className}`}
      role={alert ? 'alertdialog' : undefined}
      aria-modal="true"
      aria-labelledby={id}
      aria-describedby={description ? id + '-description' : undefined}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <div className="app-dialog-heading">
        <h2 id={id}>{title}</h2>
        {!alert && <button type="button" onClick={onClose} className="icon-button" aria-label="Close dialog"><X size={19} /></button>}
      </div>
      {description && <p id={id + '-description'}>{description}</p>}
      {children}
    </dialog>
  );
}

export function ConfirmationDialog({ title, description, action, onClose }) {
  return (
    <AppDialog alert title={title} description={description} onClose={() => onClose(false)}>
      <div className="app-dialog-actions">
        <button type="button" className="secondary-button" onClick={() => onClose(false)} autoFocus>Cancel</button>
        <button type="button" className="primary-button destructive-button" onClick={() => onClose(true)}>{action}</button>
      </div>
    </AppDialog>
  );
}
