import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, token } from './api';
import { ROLE, fmtDateTime, navigate } from './lib';
import { AppContext, Loading, useApp, useToast } from './ui';
import { Login, Register } from './pages/Auth';
import Dashboard from './pages/Dashboard';
import Course from './pages/Course';
import PublicForm from './pages/PublicForm';
import Profile from './pages/Profile';

function useHash() {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#/, '') || '/';
}

function Notifications({ unread, onRead, sidebar }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next) {
      try {
        const data = await api('/notifications');
        setItems(data.items);
        if (unread) { await api('/notifications/read', { method: 'POST' }); onRead(); }
      } catch { setItems([]); }
    }
  };
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !e.target.closest('.notif') && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="notif">
      <button type="button" className={sidebar ? 'dash-nav-item' : 'icon-btn bell'} onClick={toggle} aria-expanded={open} aria-label="Уведомления">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.8" d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4h4" /></svg>
        {sidebar && 'Уведомления'}
        {unread > 0 && <span className="bell-dot">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel">
          <h4>Уведомления</h4>
          {!items && <Loading />}
          {items && !items.length && <p className="muted">Пока ничего нет</p>}
          {items && items.map((n) => (
            <a key={n.id} className={`notif-item${n.read_at ? '' : ' unread'}`} href={n.link || '#/'} onClick={() => setOpen(false)}>
              <span>{n.text}</span>
              <time>{fmtDateTime(n.created_at)}</time>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function TopBar({ me, path }) {
  const { logout, setUnread } = useApp();
  const courseId = (path.match(/^\/c\/(\d+)/) || [])[1];
  return (
    <header className="topbar">
      <a className="brand" href="#/">
        <span className="brand-mark" aria-hidden="true">H&amp;H</span>
        <span>Hooves and horns</span>
      </a>
      {me.memberships.length > 0 && (
        <select className="course-switch" value={courseId || ''} aria-label="Курс"
          onChange={(e) => navigate(e.target.value ? `#/c/${e.target.value}` : '#/')}>
          <option value="">Все курсы</option>
          {me.memberships.map((m) => (
            <option key={m.course_id} value={m.course_id}>{m.title} — {ROLE[m.role].toLowerCase()}</option>
          ))}
        </select>
      )}
      <div className="topbar-right">
        <Notifications unread={me.unread} onRead={() => setUnread(0)} />
        <a className="user-link" href="#/profile" title="Профиль">{me.user.full_name}</a>
        <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>Выйти</button>
      </div>
    </header>
  );
}

function App() {
  const path = useHash();
  const [me, setMe] = useState(undefined);
  const [toastView, toast] = useToast();

  const loadMe = useCallback(async () => {
    if (!token.get()) { setMe(null); return null; }
    try {
      const data = await api('/me');
      setMe(data);
      return data;
    } catch {
      setMe(null);
      return null;
    }
  }, []);

  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => {
    const out = () => { setMe(null); navigate('#/login'); };
    window.addEventListener('hh-logout', out);
    return () => window.removeEventListener('hh-logout', out);
  }, []);
  // обновлять счётчик уведомлений раз в минуту
  useEffect(() => {
    if (!me) return undefined;
    const t = setInterval(() => api('/me').then(setMe).catch(() => {}), 60000);
    return () => clearInterval(t);
  }, [me]);

  const actions = useMemo(() => ({
    logout() { token.set(null); setMe(null); navigate('#/login'); },
    setUnread(n) { setMe((m) => (m ? { ...m, unread: n } : m)); },
  }), []);
  const ctx = useMemo(() => ({ me, reloadMe: loadMe, toast, ...actions }), [me, loadMe, toast, actions]);

  if (path.startsWith('/f/')) {
    return <AppContext.Provider value={ctx}><PublicForm key={path} token={path.split('/')[2]} />{toastView}</AppContext.Provider>;
  }
  if (me === undefined) return <Loading />;
  if (!me) {
    return (
      <AppContext.Provider value={ctx}>
        {path === '/register' ? <Register /> : <Login />}
        {toastView}
      </AppContext.Provider>
    );
  }
  if (path === '/login' || path === '/register') { navigate('#/'); return null; }

  const m = path.match(/^\/c\/(\d+)(\/.*)?$/);
  const notifications = <Notifications sidebar unread={me.unread} onRead={() => actions.setUnread(0)} />;
  let page;
  if (m) page = <Course key={m[1]} courseId={Number(m[1])} sub={m[2] || ''} notifications={notifications} />;
  else if (path === '/profile') page = <><TopBar me={me} path={path} /><main className="page"><Profile /></main></>;
  else page = <Dashboard path={path} notifications={notifications} />;

  return (
    <AppContext.Provider value={ctx}>
      {page}
      {toastView}
    </AppContext.Provider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
