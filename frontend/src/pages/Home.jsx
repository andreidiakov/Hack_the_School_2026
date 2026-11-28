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

function Upcoming() {
  const { data, error, reload } = useLoad('/student/courses');
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.upcoming.length) return null;
  return (
    <section className="dash-group">
      <h2>Ближайшие дедлайны</h2>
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

export default function Home({ section }) {
  const { me, reloadMe } = useApp();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [order, setOrder] = useState('new');
  const home = section.path === '/';
  const hasStudent = section.courses.some((m) => m.role === 'student');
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
        <h1>{section.label}</h1>
        {home && !!me.user.can_create_courses && <Button onClick={() => setCreating(true)}><Icon name="plus" />Создать курс</Button>}
      </header>
      {creating && <CreateCourse period={period} onClose={() => setCreating(false)} onDone={async (id) => { await reloadMe(); navigate(`#/c/${id}/members`); }} />}
      {section.path === '/works' ? <StudentWorks /> : <>
        {home && hasStudent && <Upcoming />}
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
