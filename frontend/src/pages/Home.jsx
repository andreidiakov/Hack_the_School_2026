import { useState } from 'react';
import { api } from '../api';
import { ROLE, SUB_STATUS, fmtScore, navigate, plural, relDeadline, useLoad } from '../lib';
import { Button, Empty, ErrorBox, Field, Loading, Modal, useApp } from '../ui';
import { Icon, initials } from '../dashboardIcons';

function academicPeriod() {
  const today = new Date();
  const month = today.getMonth();
  const start = today.getFullYear() - (month < 8 ? 1 : 0);
  // После четвёртого модуля июль и август относятся к завершившемуся учебному году.
  const module = [3, 3, 3, 4, 4, 4, 5, 5, 1, 1, 2, 2][month];
  return { start, module };
}

function CreateCourse({ onDone, onClose, period }) {
  const [form, setForm] = useState({
    title: '', academic_year: `${period.start}/${period.start + 1}`, module: String(Math.min(4, period.module)), groups: '',
  });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const groups = form.groups.split(/[,;\s]+/).map((g) => g.trim()).filter(Boolean);
      const { id } = await api('/courses', { method: 'POST', body: { ...form, module: Number(form.module), groups } });
      onDone(id);
    } catch (err) { setError(err); }
  };
  return (
    <Modal title="Новый курс" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Название"><input value={form.title} onChange={set('title')} placeholder="Дискретная математика" required /></Field>
        <div className="row">
          <Field label="Учебный год"><input value={form.academic_year} onChange={set('academic_year')} required /></Field>
          <Field label="Модуль">
            <select value={form.module} onChange={set('module')}>{[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}</select>
          </Field>
        </div>
        <Field label="Группы" hint="Через запятую. Можно добавить позже при импорте студентов.">
          <input value={form.groups} onChange={set('groups')} placeholder="2402, 2405, 2411" />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit">Создать курс</Button>
      </form>
    </Modal>
  );
}

function Upcoming({ data }) {
  if (!data?.upcoming.length) return null;
  return (
    <section className="home-section">
      <h2>Сдать <span>как студент</span></h2>
      <div className="dash-list">
        {data.upcoming.map((task, index) => {
          const date = new Date(task.submission_deadline);
          const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
          const now = new Date();
          const days = Math.round((day - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
          return (
            <div className="dash-row" key={task.id}>
              <time className={`dash-tile dash-date tile-${index ? 'gray' : 'amber'}`} dateTime={task.submission_deadline}>
                {date.getDate()}<small>{date.toLocaleDateString('ru', { month: 'short' }).replace('.', '')}</small>
              </time>
              <div className="dash-description">
                <strong><span className="dash-type">{task.type_name}</span>{task.title}</strong>
                <span>{task.course_title} · до {date.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })} · {days > 0 ? `через ${days} ${plural(days, 'день', 'дня', 'дней')}` : relDeadline(task.submission_deadline)}</span>
              </div>
              {task.token && <a className={`btn dash-submit ${index ? 'btn-secondary' : 'btn-primary'}`} href={`#/f/${task.token}`}>Сдать</a>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StudentWorks() {
  const { data, error, loading, reload } = useLoad('/student/courses');
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading) return <Loading />;
  const courses = data.courses.filter((course) => course.assignments.some((task) => task.submission_id));
  if (!courses.length) return <Empty title="Сданных работ пока нет">Здесь появятся ваши работы после сдачи.</Empty>;
  return courses.map((course) => (
    <section key={course.course_id} className="dash-group">
      <h2>{course.title} · {course.academic_year}</h2>
      <div className="dash-list">
        {course.assignments.filter((task) => task.submission_id).map((task) => (
          <a className="dash-row" key={task.id} href={`#/c/${course.course_id}/s/${task.submission_id}`}>
            <span className="dash-tile tile-blue">{task.type_name}</span>
            <div className="dash-description"><strong>{task.title}</strong><span>{SUB_STATUS[task.submission_status]}
              {task.final_score != null && ` · ${fmtScore(task.final_score)} из ${fmtScore(task.max_score)}`}</span></div>
            <Icon name="next" />
          </a>
        ))}
      </div>
    </section>
  ));
}

const roleAs = { teacher: 'как преподаватель', senior_assistant: 'как старший ассистент', assistant: 'как ассистент' };
const dayMonth = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
const shortDate = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' });
const daysUntil = (iso) => {
  const d = new Date(iso);
  const now = new Date();
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
};
const inDays = (n) => (n > 0 ? `через ${n} ${plural(n, 'день', 'дня', 'дней')}` : n === 0 ? 'сегодня' : 'срок прошёл');

/** «Проверить»: сводка по всем курсам, где человек проверяет работы. */
function ReviewSummary({ data, staff }) {
  if (!data) return null;
  const single = staff.length === 1 ? staff[0] : null;
  const rows = [
    ...data.assignments.map((p) => ({
      key: `a${p.assignment_id}`, title: p.title, meta: [single ? '' : p.course_title, `до ${shortDate.format(new Date(p.review_deadline)).replace('.', '')}`].filter(Boolean).join(' · '),
      done: p.done, total: p.total, href: `#/c/${p.course_id}/queue`,
    })),
    ...data.rechecks.map((r) => ({
      key: `r${r.course_id}`, title: 'Перепроверка', meta: [single ? '' : r.course_title, r.titles.join(', '), 'вслепую'].filter(Boolean).join(' · '),
      count: r.left, href: `#/c/${r.course_id}/queue`,
    })),
  ];
  return (
    <section className="home-section">
      <h2>Проверить <span>{single ? `${roleAs[single.role]} · ${single.title}` : 'как сотрудник курсов'}</span></h2>
      <div className="review-summary">
        {data.left > 0 ? (
          <div className="review-summary-head">
            <div>
              <strong>{data.left} {plural(data.left, 'работа ждёт', 'работы ждут', 'работ ждут')} проверки</strong>
              <span>Ближайший дедлайн проверки — {dayMonth.format(new Date(data.nearest_deadline))}, {inDays(daysUntil(data.nearest_deadline))}</span>
            </div>
            <a className="btn btn-primary" href={`#/c/${data.next.course_id}/r/${data.next.review_id}`}>
              Приступить к проверке
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </a>
          </div>
        ) : (
          <div className="review-summary-head is-done">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span>Всё проверено. Новые работы появятся, как только студенты их сдадут.</span>
          </div>
        )}
        {rows.length > 0 && <ul className="review-summary-rows" aria-label="По заданиям">
          {rows.map((r) => (
            <li key={r.key}>
              <span className="review-summary-title"><b>{r.title}</b><small>{r.meta}</small></span>
              {r.total ? <span className="review-summary-progress"><span className="qr-progress"><span style={{ width: `${(100 * r.done) / r.total}%` }} /></span><small>{r.done} из {r.total}</small></span>
                : <span className="review-summary-progress"><small>{r.count} {plural(r.count, 'работа', 'работы', 'работ')}</small></span>}
              <a href={r.href}>Открыть<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></a>
            </li>
          ))}
        </ul>}
      </div>
    </section>
  );
}

function greeting(fullName) {
  const h = new Date().getHours();
  const hello = h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  const parts = fullName.trim().split(/\s+/);
  return `${hello}, ${parts[1] || parts[0]}`;
}

const statusNames = { active: 'Идёт', upcoming: 'Скоро начнётся', finished: 'Завершён', unknown: 'Статус не определён' };

function courseStatus(course, period) {
  const match = course.academic_year.trim().match(/^(\d{4})(?:\s*[/–-]\s*\d{2,4})?$/);
  if (!match) return 'unknown';
  const year = Number(match[1]);
  if (year !== period.start) return year < period.start ? 'finished' : 'upcoming';
  if (course.module === period.module) return 'active';
  return course.module < period.module ? 'finished' : 'upcoming';
}

function CourseRow({ course, suffix, status }) {
  const tile = status === 'finished' ? 'gray' : ['blue', 'amber', 'purple'][(course.course_id - 1) % 3];
  return (
    <a className="dash-row" href={`#/c/${course.course_id}${suffix}`}>
      <span className={`dash-tile tile-${tile}`} aria-hidden="true">{initials(course.title)}</span>
      <div className="dash-description">
        <strong>{course.title}</strong>
        <span>Модуль {course.module} · {ROLE[course.role]}{course.group_name && ` · группа ${course.group_name}`}</span>
      </div>
      <span className={`dash-status status-${status}`}>{statusNames[status]}</span>
      <Icon name="next" />
    </a>
  );
}

export default function Home({ section, summary }) {
  const { me, reloadMe } = useApp();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [order, setOrder] = useState('new');
  const home = section.path === '/';
  const hasStudent = section.courses.some((m) => m.role === 'student');
  const staff = me.memberships.filter((m) => ['teacher', 'senior_assistant', 'assistant'].includes(m.role));
  const student = useLoad(home && hasStudent ? '/student/courses' : null);
  const toSubmit = student.data?.upcoming.length || 0;
  const toReview = summary?.data?.left || 0;
  // Блок «Проверить» — тем, кто проверяет: ассистентам, или если на человеке есть работы (преподаватель взял себе)
  const reviews = staff.some((m) => m.role !== 'teacher') || toReview > 0 || !!summary?.data?.assignments.length;
  const showFilters = section.courses.length > 1 || section.courses.some((m) => m.role !== 'student');
  const period = academicPeriod();
  const groups = new Map();
  for (const course of section.courses) {
    if (!course.title.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru'))) continue;
    if (status && status !== courseStatus(course, period)) continue;
    if (!groups.has(course.academic_year)) groups.set(course.academic_year, []);
    groups.get(course.academic_year).push(course);
  }
  const years = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
  if (order === 'new') years.reverse();

  return (
    <>
      <header className="dash-heading">
        {home ? <div className="home-hello">
          <h1>{greeting(me.user.full_name)}</h1>
          {(toSubmit > 0 || toReview > 0) && <p>{[
            toSubmit && `${toSubmit} ${plural(toSubmit, 'задание', 'задания', 'заданий')} сдать`,
            toReview && `${toReview} ${plural(toReview, 'работу', 'работы', 'работ')} проверить`,
          ].filter(Boolean).join(' · ')}</p>}
        </div> : <h1>{section.label}</h1>}
        {home && !!me.user.can_create_courses && <Button onClick={() => setCreating(true)}><Icon name="plus" />Создать курс</Button>}
      </header>
      {creating && <CreateCourse period={period} onClose={() => setCreating(false)} onDone={async (id) => { await reloadMe(); navigate(`#/c/${id}/members`); }} />}
      {section.path === '/works' ? <StudentWorks /> : <>
        {home && student.error && <ErrorBox error={student.error} onRetry={student.reload} />}
        {home && <Upcoming data={student.data} />}
        {home && summary?.error && <ErrorBox error={summary.error} onRetry={summary.reload} />}
        {home && reviews && <ReviewSummary data={summary?.data} staff={staff} />}
        {home && (toSubmit > 0 || reviews) && section.courses.length > 0 && <h2 className="home-courses-title">Мои курсы</h2>}
        {showFilters && (
          <div className="dash-filters">
            <input type="search" aria-label="Поиск по названию курса" placeholder="Поиск по названию курса" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select aria-label="Статус курса" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Все статусы</option>
              {Object.entries(statusNames).filter(([key]) => key !== 'unknown' || section.courses.some((c) => courseStatus(c, period) === key))
                .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select aria-label="Порядок учебных годов" value={order} onChange={(e) => setOrder(e.target.value)}>
              <option value="new">Сначала новые годы</option><option value="old">Сначала старые годы</option>
            </select>
          </div>
        )}
        {years.map((year) => (
          <section key={year} className="dash-group">
            <h2>{year} учебный год</h2>
            <div className="dash-list">{groups.get(year).map((m) => <CourseRow key={m.member_id} course={m} status={courseStatus(m, period)} suffix={section.suffix} />)}</div>
          </section>
        ))}
        {!years.length && (section.courses.length ? <Empty title="Курсы не найдены">
          <Button small kind="ghost" onClick={() => { setSearch(''); setStatus(''); }}>Сбросить фильтры</Button>
        </Empty> : <Empty title="Курсов пока нет">{me.user.can_create_courses ? 'Создайте свой первый курс.' : `Курсы появятся здесь, когда вас добавят по почте ${me.user.email}.`}</Empty>)}
      </>}
    </>
  );
}
