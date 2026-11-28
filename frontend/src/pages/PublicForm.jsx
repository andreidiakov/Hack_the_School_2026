import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { fmtDateTime, isPast, relDeadline } from '../lib';
import { Alert, Button, Card, ErrorBox, Field, FileList, Loading, useApp } from '../ui';

export default function PublicForm({ token }) {
  const { me } = useApp() || {};
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [groupId, setGroupId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [values, setValues] = useState({});
  const [files, setFiles] = useState({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);

  useEffect(() => {
    api(`/public/forms/${token}`).then(setForm).catch(setError);
  }, [token]);

  // если вошёл студент этого курса — подставляем его самого
  useEffect(() => {
    if (!form || !me) return;
    const mem = me.memberships.find((m) => m.course_id === form.course.id && m.role === 'student');
    if (!mem) return;
    const g = form.groups.find((x) => x.students.some((s) => s.id === mem.member_id));
    if (g) { setGroupId(String(g.id)); setMemberId(String(mem.member_id)); }
  }, [form, me]);

  const group = useMemo(() => form?.groups.find((g) => String(g.id) === groupId), [form, groupId]);

  if (error) return <div className="public"><ErrorBox error={error} /></div>;
  if (!form) return <Loading />;
  const a = form.assignment;
  const late = isPast(a.submission_deadline);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.append('member_id', memberId);
    form.questions.forEach((q) => {
      if (q.type === 'file') (files[q.id] || []).forEach((f) => fd.append(`f_${q.id}`, f));
      else fd.append(`q_${q.id}`, values[q.id] || '');
    });
    setBusy(true);
    try {
      setSent(await api(`/public/forms/${token}/submit`, { method: 'POST', form: fd }));
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="public">
        <Card className="sent">
          <div className="sent-mark" aria-hidden="true">✓</div>
          <h1>{sent.resubmitted ? 'Работа пересдана' : 'Работа сдана'}</h1>
          <p><strong>{sent.student}</strong> · {sent.assignment}</p>
          <p className="muted">Принята {fmtDateTime(sent.submitted_at)}.{sent.late && ' Это позже дедлайна — проверяющий увидит отметку.'}</p>
          <p className="small">Статус и оценку можно смотреть в личном кабинете: <a href="#/register">регистрация по почте ВШЭ</a> или <a href="#/login">вход</a>.</p>
          <Button kind="secondary" onClick={() => setSent(null)}>Сдать ещё раз</Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="public">
      <div className="public-head">
        <span className="brand"><span className="brand-mark">H&amp;H</span> {form.course.title}</span>
        {me ? <a href="#/">Личный кабинет</a> : <a href="#/login">Войти</a>}
      </div>
      <h1>{a.type_name}: {a.title}</h1>
      <p className={late ? 'text-error' : 'muted'}>Сдать до {fmtDateTime(a.submission_deadline)} · {relDeadline(a.submission_deadline)}</p>
      {!form.is_open && <Alert tone="warn">Приём работ по этому заданию закрыт.</Alert>}
      {form.is_open && late && <Alert tone="warn">Дедлайн прошёл. Работу можно сдать, но она будет отмечена как поздняя.</Alert>}
      {(a.description || form.files.length > 0) && (
        <Card title="Задание">
          {a.description && <p className="pre">{a.description}</p>}
          <FileList files={form.files} formToken={token} empty="" />
        </Card>
      )}
      {form.is_open && (
        <form onSubmit={submit}>
          <Card title="Кто сдаёт">
            <div className="row">
              <Field label="Группа">
                <select id="pf-group" value={groupId} onChange={(e) => { setGroupId(e.target.value); setMemberId(''); }} required>
                  <option value="">Выберите группу</option>
                  {form.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </Field>
              <Field label="Я" wide>
                <select id="pf-student" value={memberId} onChange={(e) => setMemberId(e.target.value)} required disabled={!group}>
                  <option value="">{group ? 'Найдите себя в списке' : 'Сначала выберите группу'}</option>
                  {group?.students.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                </select>
              </Field>
            </div>
            <p className="muted small">Нет себя в списке? Напишите старшему ассистенту — вас добавят в курс.</p>
          </Card>
          <Card title="Ответ">
            <div className="stack">
              {form.questions.map((q) => (
                <Field key={q.id} label={`${q.text}${q.is_required ? ' *' : ''}`}>
                  {q.type === 'file' && (
                    <input type="file" multiple required={q.is_required} aria-label={q.text}
                      onChange={(e) => setFiles({ ...files, [q.id]: [...e.target.files] })} />
                  )}
                  {q.type === 'text' && (
                    <textarea rows={3} required={q.is_required} value={values[q.id] || ''}
                      onChange={(e) => setValues({ ...values, [q.id]: e.target.value })} />
                  )}
                  {q.type === 'choice' && (
                    <div className="choices">
                      {q.options.map((o) => (
                        <label key={o} className="check">
                          <input type="radio" name={`q${q.id}`} value={o} required={q.is_required}
                            checked={values[q.id] === o} onChange={() => setValues({ ...values, [q.id]: o })} /> {o}
                        </label>
                      ))}
                    </div>
                  )}
                </Field>
              ))}
            </div>
          </Card>
          <ErrorBox error={error} />
          <Button type="submit" disabled={busy || !memberId}>{busy ? 'Отправляем…' : 'Сдать работу'}</Button>
        </form>
      )}
    </div>
  );
}
