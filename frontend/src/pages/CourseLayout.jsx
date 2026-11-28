import { useEffect, useRef, useState } from 'react';
import { Icon } from '../dashboardIcons';
import { ROLE, navigate } from '../lib';
import Sidebar from '../Sidebar';
import { useApp } from '../ui';

const compactScreen = window.matchMedia('(max-width: 760px)');
const preferenceKey = 'hh_course_sidebar_hidden';

function PanelButton({ expanded, onClick, buttonRef }) {
  const label = expanded ? 'Скрыть меню курса' : 'Открыть меню курса';
  return (
    <button ref={buttonRef} className="course-panel-button" type="button" onClick={onClick}
      aria-label={label} title={label} aria-controls="course-navigation" aria-expanded={expanded}>
      <Icon name="panel" />
    </button>
  );
}

export default function CourseLayout({ courseId, items = [], active, notifications, children }) {
  const { me } = useApp();
  const [compact, setCompact] = useState(compactScreen.matches);
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(preferenceKey) === '1'; } catch { return false; }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dialog = useRef(null);
  const menuButton = useRef(null);
  const sidebarButton = useRef(null);

  useEffect(() => {
    const resize = () => { setCompact(compactScreen.matches); setDrawerOpen(false); };
    compactScreen.addEventListener('change', resize);
    return () => compactScreen.removeEventListener('change', resize);
  }, []);

  const toggle = () => {
    if (compact) {
      if (dialog.current.open) dialog.current.close();
      else {
        dialog.current.showModal();
        setDrawerOpen(true);
      }
    } else {
      setHidden(!hidden);
      const nextButton = hidden ? sidebarButton : menuButton;
      requestAnimationFrame(() => nextButton.current?.focus({ preventScroll: true }));
      try { localStorage.setItem(preferenceKey, hidden ? '0' : '1'); } catch { /* приватный режим */ }
    }
  };

  const sidebar = (
    <Sidebar id="course-navigation" className="course-side" headerAction={
      <PanelButton expanded buttonRef={sidebarButton} onClick={toggle} />
    }>
      <div className="course-side-body">
        <a className="dash-nav-item" href="#/"><Icon name="courses" />Мои курсы</a>
        {!!me.memberships.length && <select aria-label="Переключить курс" value={courseId}
          onChange={(e) => navigate(`#/c/${e.target.value}`)}>
          {me.memberships.map((m) => <option key={m.course_id} value={m.course_id}>{m.title} — {ROLE[m.role]}</option>)}
        </select>}
        <nav aria-label="Разделы курса">
          {items.map((item) => (
            <a className="dash-nav-item" key={item.key} href={item.href}
              aria-current={item.key === active ? 'page' : undefined}>
              <Icon name={item.icon} />{item.label}
            </a>
          ))}
        </nav>
        {notifications}
      </div>
    </Sidebar>
  );

  return (
    <div className={`dashboard course-layout${!compact && !hidden ? ' with-course-side' : ''}`}>
      {compact ? (
        <dialog ref={dialog} className="course-drawer" aria-label="Меню курса" onClose={() => {
          setDrawerOpen(false);
          menuButton.current?.focus({ preventScroll: true });
        }}
          onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
          {sidebar}
        </dialog>
      ) : !hidden && sidebar}
      <main className="course-main">
        {(compact || hidden) && (
          <div className="course-toolbar">
            <PanelButton expanded={compact && drawerOpen} buttonRef={menuButton} onClick={toggle} />
          </div>
        )}
        <div className="page course-content">{children}</div>
      </main>
    </div>
  );
}
