import { useState } from 'react';
import { api } from '../api';
import { ROLE, fmtDateTime, navigate, relDeadline, useLoad } from '../lib';
import { Badge, Button, Card, Empty, ErrorBox, Field, useApp } from '../ui';

function CreateCourse({ onDone }) {
  const [form, setForm] = useState({ title: '', academic_year: '2026/2027', module: '2', groups: '' });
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
    <Card title="Новый курс">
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
    </Card>
  );
}

function Upcoming() {
  const { data } = useLoad('/student/courses');
  if (!data?.upcoming?.length) return null;
  return (
    <Card title="Ближайшие дедлайны">
      <ul className="deadlines">
        {data.upcoming.map((t) => (
          <li key={`${t.course_id}-${t.id}`}>
            <div>
              <strong>{t.type_name}: {t.title}</strong>
              <span className="muted"> · {t.course_title}</span>
            </div>
            <div className="deadline-right">
              <span>{fmtDateTime(t.submission_deadline)}</span>
              <span className="muted small">{relDeadline(t.submission_deadline)}</span>
              {t.token && <a className="btn btn-primary btn-sm" href={`#/f/${t.token}`}>Сдать</a>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function Home() {
  const { me, reloadMe } = useApp();
  const [creating, setCreating] = useState(false);
  const isStudent = me.memberships.some((m) => m.role === 'student');
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Мои курсы</h1>
          <p className="muted">Роль у вас своя в каждом курсе</p>
        </div>
        {me.user.can_create_courses ? (
          <Button kind={creating ? 'secondary' : 'primary'} onClick={() => setCreating(!creating)}>
            {creating ? 'Отмена' : 'Создать курс'}
          </Button>
        ) : null}
      </div>
      {creating && (
        <div className="narrow-block">
          <CreateCourse onDone={async (id) => { await reloadMe(); navigate(`#/c/${id}/members`); }} />
        </div>
      )}
      {isStudent && <Upcoming />}
      {me.memberships.length === 0 ? (
        <Empty title="Курсов пока нет">
          Преподаватель добавит вас в курс по почте {me.user.email} — после этого курс появится здесь.
        </Empty>
      ) : (
        <div className="course-grid">
          {me.memberships.map((m) => (
            <a key={m.member_id} className="course-card" href={`#/c/${m.course_id}`}>
              <span className="course-title">{m.title}</span>
              <span className="muted">{m.academic_year}, модуль {m.module}</span>
              <span className="course-meta">
                <Badge tone={m.role === 'student' ? 'neutral' : 'info'}>{ROLE[m.role]}</Badge>
                {m.group_name && <span className="muted">группа {m.group_name}</span>}
              </span>
            </a>
          ))}
        </div>
      )}
      {!me.user.can_create_courses && (
        <p className="muted small">Создавать курсы могут только преподаватели: отметку ставит администратор системы.</p>
      )}
    </div>
  );
}
