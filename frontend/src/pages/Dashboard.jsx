import { useApp } from '../ui';
import { useLoad } from '../lib';
import Home from './Home';
import Simulation from './Simulation';

import { Icon } from '../dashboardIcons';
import Sidebar from '../Sidebar';

const sections = [
  { path: '/', label: 'Главная', icon: 'courses', suffix: '' },
  { path: '/gradebooks', label: 'Ведомости', icon: 'gradebooks', suffix: '/gradebook', roles: ['teacher', 'senior_assistant'] },
  { path: '/queues', label: 'Очередь проверки', icon: 'queues', suffix: '/queue', roles: ['assistant', 'senior_assistant'] },
  { path: '/works', label: 'Мои работы', icon: 'works', suffix: '', roles: ['student'] },
  { path: '/simulation', label: 'Симуляция', icon: 'stats', suffix: '', roles: ['teacher', 'senior_assistant'] },
];

export default function Dashboard({ path, notifications }) {
  const { me } = useApp();
  const menus = sections.map((section) => ({
    ...section,
    courses: me.memberships.filter((m) => !section.roles || section.roles.includes(m.role)),
  })).filter((section) => !section.roles || section.courses.length);
  const active = menus.find((section) => section.path === path) || menus[0];
  const staff = me.memberships.some((m) => ['teacher', 'senior_assistant', 'assistant'].includes(m.role));
  const summary = useLoad(staff ? '/me/review-summary' : null);
  // Очередь проверки: если курс один, сразу в его очередь, без промежуточного списка
  const hrefOf = (item) => (item.path === '/queues' && item.courses.length === 1 ? `#/c/${item.courses[0].course_id}/queue` : `#${item.path}`);
  return (
    <div className="dashboard">
      <Sidebar>
        <nav aria-label="Основная навигация">
          {menus.map((item) => (
            <a key={item.path} className="dash-nav-item" href={hrefOf(item)}
              aria-current={item.path === active.path ? 'page' : undefined}>
              <Icon name={item.icon} />{item.label}
              {item.path === '/queues' && summary.data?.left > 0 && <span className="dash-count" aria-label={`ждут проверки: ${summary.data.left}`}>{summary.data.left}</span>}
            </a>
          ))}
          {notifications}
        </nav>
      </Sidebar>
      <main className={`dash-main${active.path === '/simulation' ? ' dash-main-wide' : ''}`}>{active.path === '/simulation' ? <Simulation /> : <Home key={active.path} section={active} summary={summary} />}</main>
    </div>
  );
}
