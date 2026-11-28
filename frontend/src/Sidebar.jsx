import { Icon, initials } from './dashboardIcons';
import { useApp } from './ui';

export default function Sidebar({ children, className = '', headerAction, id }) {
  const { me, logout } = useApp();
  return (
    <aside className={`dash-side ${className}`} id={id}>
      <div className="dash-side-heading">
        <a className="brand" href="#/"><span className="brand-mark" aria-hidden="true">H&amp;H</span>Hooves and horns</a>
        {headerAction}
      </div>
      {children}
      <div className="dash-account">
        <a href="#/profile" title="Профиль"><span className="dash-avatar">{initials(me.user.full_name)}</span>{me.user.full_name}</a>
        <button className="icon-btn" type="button" onClick={logout} aria-label="Выйти" title="Выйти"><Icon name="logout" /></button>
      </div>
    </aside>
  );
}
