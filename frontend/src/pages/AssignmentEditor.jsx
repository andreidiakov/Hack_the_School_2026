import { useEffect, useState } from 'react';
import { api } from '../api';
import { QTYPE_NAME, fmtScore, fromLocalInput, navigate, toLocalInput } from '../lib';
import { Alert, Button, Card, ErrorBox, Field, Loading, useApp } from '../ui';

const inDays = (d, h = 23, m = 59) => {
  const x = new Date();
  x.setDate(x.getDate() + d);
  x.setHours(h, m, 0, 0);
  return x.toISOString();
};

const EMPTY = {
  type: 'hw', title: '', description: '', grading_format: 'by_criteria', max_score: 10,
  submission_deadline: inDays(7), review_deadline: inDays(14),
  criteria: [{ title: 'Решение', max_points: 7, description: '' }, { title: 'Оформление', max_points: 3, description: '' }],
  questions: [{ type: 'file', text: 'Файл с решением', options: null, is_required: true },
    { type: 'text', text: 'Комментарий для проверяющего', options: null, is_required: false }],
};

export default function AssignmentEditor({ ctx, aid }) {
  const { toast } = useApp();
  const [form, setForm] = useState(aid ? null : EMPTY);
  const [locked, setLocked] = useState(false);
  const [status, setStatus] = useState('draft');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!aid) return;
    api(`/assignments/${aid}`).then((a) => {
      setForm({
        type: a.type, title: a.title, description: a.description || '', grading_format: a.grading_format,
        max_score: a.max_score, submission_deadline: a.submission_deadline, review_deadline: a.review_deadline,
        criteria: a.criteria.map((c) => ({ id: c.id, title: c.title, max_points: c.max_points, description: c.description || '' })),
        questions: a.questions.map((q) => ({ type: q.type, text: q.text, options: q.options, is_required: !!q.is_required })),
      });
      setLocked(a.has_submissions);
      setStatus(a.status);
    }).catch(setError);
  }, [aid]);

  if (!form) return error ? <ErrorBox error={error} /> : <Loading />;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setCrit = (i, k, v) => setForm({ ...form, criteria: form.criteria.map((c, j) => (j === i ? { ...c, [k]: v } : c)) });
  const setQ = (i, k, v) => setForm({ ...form, questions: form.questions.map((q, j) => (j === i ? { ...q, [k]: v } : q)) });
  const moveCrit = (i, d) => {
    const next = [...form.criteria];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setForm({ ...form, criteria: next });
  };
  const sum = form.criteria.reduce((s, c) => s + (Number(c.max_points) || 0), 0);
  const over = form.grading_format === 'by_criteria' && sum > Number(form.max_score);

  const save = async (publish) => {
    setError(null);
    setBusy(true);
    const payload = {
      ...form,
      max_score: Number(form.max_score),
      criteria: form.criteria.filter((c) => c.title.trim()).map((c) => ({ ...c, max_points: Number(c.max_points) })),
      questions: form.questions.map((q) => ({
        ...q,
        options: q.type === 'choice' ? (Array.isArray(q.options) ? q.options : String(q.options || '').split(/\n|;/)).map((o) => o.trim()).filter(Boolean) : null,
      })),
    };
    if (locked) delete payload.questions;
    try {
      if (aid) {
        await api(`/assignments/${aid}`, { method: 'PUT', body: payload });
        toast(status !== 'draft' ? 'Сохранено. Если менялись критерии, ассистенты получат уведомление.' : 'Сохранено');
        navigate(`${ctx.base}/a/${aid}`);
      } else {
        const { id } = await api(`/courses/${ctx.courseId}/assignments`, { method: 'POST', body: { ...payload, publish } });
        toast(publish ? 'Задание опубликовано — скопируйте ссылку на форму' : 'Черновик сохранён');
        navigate(`${ctx.base}/a/${id}`);
      }
    } catch (e) {
      setError(e);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="editor">
      <a className="back" href={aid ? `${ctx.base}/a/${aid}` : `${ctx.base}/assignments`}>← Назад</a>
      <h2>{aid ? 'Редактирование задания' : 'Новое задание'}</h2>
      <ErrorBox error={error} />
      <Card title="Основное">
        <div className="row">
          <Field label="Тип">
            <select value={form.type} onChange={set('type')}>
              <option value="hw">ДЗ</option><option value="mini_test">МКР</option><option value="test">КР</option>
            </select>
          </Field>
          <Field label="Название" wide><input value={form.title} onChange={set('title')} placeholder="ДЗ 1. Множества и отношения" /></Field>
        </div>
        <Field label="Текст задания" hint="Условие можно также приложить файлом после сохранения">
          <textarea rows={4} value={form.description} onChange={set('description')} />
        </Field>
        <div className="row">
          <Field label="Дедлайн сдачи для студентов">
            <input type="datetime-local" value={toLocalInput(form.submission_deadline)}
              onChange={(e) => setForm({ ...form, submission_deadline: fromLocalInput(e.target.value) })} />
          </Field>
          <Field label="Дедлайн проверки для ассистентов">
            <input type="datetime-local" value={toLocalInput(form.review_deadline)}
              onChange={(e) => setForm({ ...form, review_deadline: fromLocalInput(e.target.value) })} />
          </Field>
        </div>
      </Card>

      <Card title="Оценивание">
        <div className="row">
          <Field label="Формат">
            <select value={form.grading_format} onChange={set('grading_format')}>
              <option value="by_criteria">По пунктам: балл и комментарий к каждому</option>
              <option value="overall">Общая оценка за задание</option>
            </select>
          </Field>
          <Field label="Максимальная оценка" hint="Не больше 10">
            <input type="number" min="0.5" max="10" step="0.5" value={form.max_score} onChange={set('max_score')} />
          </Field>
        </div>
        <h4 className="subhead">
          Критерии {form.grading_format === 'overall' && <span className="muted small">— для общей оценки необязательны, служат подсказкой</span>}
        </h4>
        <div className="crit-editor">
          {form.criteria.map((c, i) => (
            <div className="crit-row" key={c.id || `n${i}`}>
              <span className="crit-num">{i + 1}</span>
              <input value={c.title} onChange={(e) => setCrit(i, 'title', e.target.value)} placeholder="Название пункта" aria-label="Название критерия" />
              <input type="number" min="0.5" step="0.5" className="input-xs" value={c.max_points}
                onChange={(e) => setCrit(i, 'max_points', e.target.value)} aria-label="Баллы" />
              <input className="crit-desc" value={c.description} onChange={(e) => setCrit(i, 'description', e.target.value)}
                placeholder="Что проверяем, за что снимаем баллы" aria-label="Описание критерия" />
              <div className="crit-tools">
                <button type="button" className="icon-btn" onClick={() => moveCrit(i, -1)} aria-label="Выше">↑</button>
                <button type="button" className="icon-btn" onClick={() => moveCrit(i, 1)} aria-label="Ниже">↓</button>
                <button type="button" className="icon-btn" onClick={() => setForm({ ...form, criteria: form.criteria.filter((_, j) => j !== i) })} aria-label="Удалить">×</button>
              </div>
            </div>
          ))}
        </div>
        <div className="crit-foot">
          <Button kind="ghost" small onClick={() => setForm({ ...form, criteria: [...form.criteria, { title: '', max_points: 1, description: '' }] })}>+ Добавить пункт</Button>
          <span className={over ? 'text-error' : 'muted'}>Сумма: {fmtScore(sum)} из {fmtScore(form.max_score)}</span>
        </div>
        {aid && status !== 'draft' && <Alert tone="warn">Задание опубликовано: изменения критериев попадут в историю, ассистенты получат уведомление.</Alert>}
      </Card>

      <Card title="Форма сдачи">
        {locked && <Alert tone="warn">Работы уже сдают — поля формы менять нельзя.</Alert>}
        <div className="q-editor">
          {form.questions.map((q, i) => (
            <div className="q-row" key={i}>
              <select value={q.type} disabled={locked} onChange={(e) => setQ(i, 'type', e.target.value)} aria-label="Тип поля">
                {Object.entries(QTYPE_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input value={q.text} disabled={locked} onChange={(e) => setQ(i, 'text', e.target.value)} placeholder="Вопрос или подпись поля" aria-label="Текст поля" />
              <label className="check"><input type="checkbox" checked={q.is_required} disabled={locked} onChange={(e) => setQ(i, 'is_required', e.target.checked)} /> обязательно</label>
              {!locked && <button type="button" className="icon-btn" onClick={() => setForm({ ...form, questions: form.questions.filter((_, j) => j !== i) })} aria-label="Удалить поле">×</button>}
              {q.type === 'choice' && (
                <textarea className="q-options" rows={2} disabled={locked} placeholder="Варианты, каждый с новой строки"
                  value={Array.isArray(q.options) ? q.options.join('\n') : (q.options || '')}
                  onChange={(e) => setQ(i, 'options', e.target.value)} aria-label="Варианты ответа" />
              )}
            </div>
          ))}
        </div>
        {!locked && <Button kind="ghost" small onClick={() => setForm({ ...form, questions: [...form.questions, { type: 'text', text: '', options: null, is_required: false }] })}>+ Добавить поле</Button>}
        <p className="muted small">Студент выбирает себя из списка своей группы, поэтому ФИО и почту в форму добавлять не нужно.</p>
      </Card>

      <div className="sticky-actions">
        {aid ? (
          <Button onClick={() => save(false)} disabled={busy || over}>Сохранить</Button>
        ) : (
          <>
            <Button kind="secondary" onClick={() => save(false)} disabled={busy || over}>Сохранить черновик</Button>
            <Button onClick={() => save(true)} disabled={busy || over}>Опубликовать</Button>
          </>
        )}
      </div>
    </div>
  );
}
