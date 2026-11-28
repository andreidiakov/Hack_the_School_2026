import { useState } from 'react';
import { api } from '../api';
import { ROLE, useLoad } from '../lib';
import { Alert, Badge, Button, Card, ErrorBox, Field, Loading, useApp } from '../ui';

function AddMember({ ctx, onDone }) {
  const [form, setForm] = useState({ email: '', full_name: '', role: 'assistant', group_name: '' });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(`/courses/${ctx.courseId}/members`, { method: 'POST', body: form });
      setForm({ ...form, email: '', full_name: '' });
      onDone('Участник добавлен. Если аккаунта ещё нет, курс появится после регистрации по этой почте.');
    } catch (err) { setError(err); }
  };
  return (
    <Card title="Добавить участника">
      <form className="stack" onSubmit={submit}>
        <Field label="Почта ВШЭ"><input type="email" value={form.email} onChange={set('email')} required /></Field>
        <Field label="ФИО"><input value={form.full_name} onChange={set('full_name')} required /></Field>
        <div className="row">
          <Field label="Роль в курсе">
            <select value={form.role} onChange={set('role')}>
              {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {form.role === 'student' && (
            <Field label="Группа">
              <input list="groups" value={form.group_name} onChange={set('group_name')} required />
              <datalist id="groups">{ctx.groups.map((g) => <option key={g.id} value={g.name} />)}</datalist>
            </Field>
          )}
        </div>
        <ErrorBox error={error} />
        <Button type="submit">Добавить</Button>
      </form>
    </Card>
  );
}

function ImportStudents({ ctx, onDone }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const submit = async () => {
    setError(null);
    try {
      const r = await api(`/courses/${ctx.courseId}/members/import`, { method: 'POST', body: { text } });
      setResult(r);
      if (r.created) { setText(''); onDone(`Импортировано студентов: ${r.created}`); }
    } catch (err) { setError(err); }
  };
  const fromFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result || ''));
    reader.readAsText(file, 'utf-8');
  };
  return (
    <Card title="Импорт студентов">
      <p className="muted small">Строки «ФИО;почта;группа» — можно вставить из таблицы (разделитель ; , или табуляция) или загрузить CSV. Новые группы создадутся сами.</p>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={'Алексеев Артём;aalekseev@edu.hse.ru;2402\nБелова Дарья;dbelova@edu.hse.ru;2402'} aria-label="Список студентов" />
      <div className="inline">
        <Button onClick={submit} disabled={!text.trim()}>Импортировать</Button>
        <label className="btn btn-secondary btn-sm">Загрузить CSV<input type="file" accept=".csv,.txt" hidden onChange={(e) => fromFile(e.target.files[0])} /></label>
      </div>
      <ErrorBox error={error} />
      {result && (
        <Alert tone={result.problems.length ? 'warn' : 'ok'}>
          Добавлено: {result.created}, уже были в курсе: {result.skipped}.
          {result.problems.length > 0 && <ul>{result.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        </Alert>
      )}
    </Card>
  );
}

export default function Members({ ctx }) {
  const { toast } = useApp();
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/members`);
  const [groupFilter, setGroupFilter] = useState('');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const teacher = ctx.perm.is_teacher;
  const staff = data.items.filter((m) => m.role !== 'student');
  const students = data.items.filter((m) => m.role === 'student' && (!groupFilter || m.group_name === groupFilter));

  const patch = async (m, changes) => {
    try {
      await api(`/courses/${ctx.courseId}/members/${m.id}`, { method: 'PATCH', body: changes });
      toast('Сохранено');
      reload();
      if (m.id === ctx.me.id) ctx.reload();
    } catch (e) { toast(e.message, 'error'); }
  };
  const done = (msg) => { toast(msg); reload(); ctx.reload(); };

  return (
    <div>
      <div className="section-head"><h2>Участники</h2></div>
      {!teacher && <Alert>Добавлять участников и выдавать права может преподаватель курса.</Alert>}
      <Card title={`Сотрудники · ${staff.length}`}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>ФИО</th><th>Почта</th><th>Роль</th><th>Создание заданий</th><th>Перепроверка</th><th>Аккаунт</th><th>Активен</th></tr></thead>
            <tbody>
              {staff.map((m) => {
                const manager = m.role === 'teacher' || m.role === 'senior_assistant';
                return (
                  <tr key={m.id} className={m.is_active ? '' : 'row-muted'}>
                    <td>{m.full_name}</td>
                    <td className="small">{m.email}</td>
                    <td>{teacher ? (
                      <select value={m.role} onChange={(e) => patch(m, { role: e.target.value })} aria-label="Роль">
                        {['teacher', 'senior_assistant', 'assistant'].map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
                      </select>) : ROLE[m.role]}</td>
                    <td>{manager ? <span className="muted small">по роли</span> : (
                      <input type="checkbox" disabled={!teacher} checked={!!m.can_create_assignments}
                        onChange={(e) => patch(m, { can_create_assignments: e.target.checked })} aria-label="Право создания заданий" />)}</td>
                    <td>{manager ? <span className="muted small">по роли</span> : (
                      <input type="checkbox" disabled={!teacher} checked={!!m.can_recheck}
                        onChange={(e) => patch(m, { can_recheck: e.target.checked })} aria-label="Право перепроверки" />)}</td>
                    <td>{m.registered ? <Badge tone="ok">есть</Badge> : <Badge>ждёт регистрации</Badge>}</td>
                    <td><input type="checkbox" disabled={!teacher} checked={!!m.is_active} onChange={(e) => patch(m, { is_active: e.target.checked })} aria-label="Активен" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">Преподавателей в курсе может быть несколько. У старшего ассистента и преподавателя права есть по роли.</p>
      </Card>

      {teacher && (
        <div className="grid-2">
          <AddMember ctx={ctx} onDone={done} />
          <ImportStudents ctx={ctx} onDone={done} />
        </div>
      )}

      <Card title={`Студенты · ${data.items.filter((m) => m.role === 'student').length}`} actions={
        <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="Группа">
          <option value="">Все группы</option>
          {ctx.groups.map((g) => <option key={g.id} value={g.name}>{g.name}</option>)}
        </select>}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>ФИО</th><th>Почта</th><th>Группа</th><th>Аккаунт</th>{teacher && <th>Активен</th>}</tr></thead>
            <tbody>
              {students.map((m) => (
                <tr key={m.id} className={m.is_active ? '' : 'row-muted'}>
                  <td>{m.full_name}</td>
                  <td className="small">{m.email}</td>
                  <td>{m.group_name}</td>
                  <td>{m.registered ? <Badge tone="ok">есть</Badge> : <span className="muted small">нет — сдаёт по ссылке</span>}</td>
                  {teacher && <td><input type="checkbox" checked={!!m.is_active} onChange={(e) => patch(m, { is_active: e.target.checked })} aria-label="Активен" /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
