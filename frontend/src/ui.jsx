import { createContext, useContext, useEffect, useState } from 'react';
import { fileUrl, publicFileUrl } from './api';
import { fmtSize } from './lib';

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

export function Button({ kind = 'primary', small, className = '', ...props }) {
  return <button type="button" className={`btn btn-${kind}${small ? ' btn-sm' : ''} ${className}`} {...props} />;
}

export function LinkButton({ kind = 'secondary', small, href, children, ...props }) {
  return <a className={`btn btn-${kind}${small ? ' btn-sm' : ''}`} href={href} {...props}>{children}</a>;
}

export function Field({ label, hint, children, wide }) {
  return (
    <label className={`field${wide ? ' field-wide' : ''}`}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Badge({ tone = 'neutral', children, title }) {
  return <span className={`badge badge-${tone}`} title={title}>{children}</span>;
}

export function Card({ title, actions, children, className = '' }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          {title && <h3>{title}</h3>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Loading({ text = 'Загрузка…' }) {
  return <div className="loading"><span className="spinner" />{text}</div>;
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert-error">
      {error.message || String(error)}
      {onRetry && <Button kind="ghost" small onClick={onRetry}>Повторить</Button>}
    </div>
  );
}

export function Alert({ tone = 'info', children }) {
  return <div className={`alert alert-${tone}`}>{children}</div>;
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть">×</button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Tabs({ items, active }) {
  return (
    <nav className="tabs">
      {items.map((t) => (
        <a key={t.key} href={t.href} className={`tab${active === t.key ? ' tab-active' : ''}`}>
          {t.label}
          {t.count ? <span className="tab-count">{t.count}</span> : null}
        </a>
      ))}
    </nav>
  );
}

export function FileList({ files, formToken, empty = 'Файлов нет' }) {
  if (!files?.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="files">
      {files.map((f) => (
        <li key={f.id}>
          <a href={formToken ? publicFileUrl(formToken, f.id) : fileUrl(f.id)} target="_blank" rel="noreferrer">
            {f.name}
          </a>
          <span className="muted"> · {fmtSize(f.size_bytes)}</span>
          {f.question && <span className="muted"> · {f.question}</span>}
        </li>
      ))}
    </ul>
  );
}

export function Contacts({ person }) {
  if (!person) return null;
  const tg = person.telegram?.replace(/^@/, '');
  return (
    <span className="contacts">
      {tg && <a href={`https://t.me/${tg}`} target="_blank" rel="noreferrer">Telegram @{tg}</a>}
      {person.vk && <a href={person.vk.startsWith('http') ? person.vk : `https://${person.vk}`} target="_blank" rel="noreferrer">VK</a>}
      {!tg && !person.vk && <span className="muted">контакты не указаны</span>}
    </span>
  );
}

export function useToast() {
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), toast.tone === 'error' ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const view = toast ? <div className={`toast toast-${toast.tone}`} role="status">{toast.text}</div> : null;
  return [view, (text, tone = 'ok') => setToast({ text, tone, at: Date.now() })];
}

export function Confirm({ text, onYes, onClose, yes = 'Да', danger }) {
  return (
    <Modal title="Подтвердите" onClose={onClose}
      footer={<><Button kind="secondary" onClick={onClose}>Отмена</Button>
        <Button kind={danger ? 'danger' : 'primary'} onClick={() => { onYes(); onClose(); }}>{yes}</Button></>}>
      <p>{text}</p>
    </Modal>
  );
}
