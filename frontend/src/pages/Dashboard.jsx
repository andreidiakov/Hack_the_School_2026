import { useApp } from '../ui';
import Home from './Home';

import { Icon } from '../dashboardIcons';
import Sidebar from '../Sidebar';

const sections = [
  { path: '/', label: 'Мои курсы', icon: 'courses', suffix: '' },
  { path: '/gradebooks', label: 'Ведомости', icon: 'gradebooks', suffix: '/gradebook', roles: ['teacher', 'senior_assistant'] },
  { path: '/queues', label: 'Очередь проверки', icon: 'queues', suffix: '/queue', roles: ['assistant', 'senior_assistant'] },
  { path: '/works', label: 'Мои работы', icon: 'works', suffix: '', roles: ['student'] },
];

export default function Dashboard({ path, notifications }) {
  const { me } = useApp();
  const menus = sections.map((section) => ({
    ...section,
    courses: me.memberships.filter((m) => !section.roles || section.roles.includes(m.role)),
  })).filter((section) => !section.roles || section.courses.length);
  const active = menus.find((section) => section.path === path) || menus[0];
  return (
    <div className="dashboard">
      <Sidebar>
        <nav aria-label="Основная навигация">
          {menus.map((item) => (
            <a key={item.path} className="dash-nav-item" href={`#${item.path}`}
              aria-current={item.path === active.path ? 'page' : undefined}>
              <Icon name={item.icon} />{item.label}
            </a>
          ))}
          {notifications}
        </nav>
      </Sidebar>
      <main className="dash-main"><Home key={active.path} section={active} /></main>
    </div>
  );
}
