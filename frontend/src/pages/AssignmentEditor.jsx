import { useEffect, useRef, useState } from 'react';
import { api, fileUrl } from '../api';
import { Icon } from '../dashboardIcons';
import { A_STATUS, A_TONE, QTYPE_NAME, TYPE_NAME, fmtDateTime, fmtScore, fmtSize, fromLocalInput, navigate, plural, splitAssignmentTitle, toLocalInput } from '../lib';
import { AutoTextarea, CriteriaEditor, countCriteria, firstLine } from '../rubric';
import { Alert, Badge, Button, Card, ErrorBox, Field, LinkButton, Loading, useApp } from '../ui';

const inDays = (d, h = 23, m = 59) => {
  const x = new Date();
  x.setDate(x.getDate() + d);
  x.setHours(h, m, 0, 0);
  return x.toISOString();
};

const emptyForm = () => ({
  type: 'hw', number: '', topic: '', description: '', grading_format: 'by_criteria', max_score: 10,
  submission_deadline: inDays(7), review_deadline: inDays(14),
  criteria: [{ title: '', max_points: 10, description: '', solution: '' }],
  questions: [{ type: 'file', text: 'Файл с решением', options: null, is_required: true },
    { type: 'text', text: 'Комментарий для проверяющего', options: null, is_required: false }],
});

function RubricTask({ c, i, count, open, onToggle, onChange, onMove, onRemove }) {
  const item = useRef(null);
  const [dragOver, setDragOver] = useState(false);
  const label = c.title.trim() || `Задача ${i + 1}`;
  const preview = firstLine(c.solution) || firstLine(c.description);
  const n = countCriteria(c.description);
  return (
    <div ref={item} className={`rubric-item${open ? ' is-open' : ''}${dragOver ? ' is-drop' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('text/x-task')) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); const from = Number(e.dataTransfer.getData('text/x-task')); if (!Number.isNaN(from)) onMove(from, i); }}
      onDragEnd={() => item.current?.removeAttribute('draggable')}>
      <div className="rubric-item-head">
        <button type="button" className="rubric-grip" aria-label={`Переместить ${label}: стрелки вверх и вниз`}
          onMouseDown={() => item.current?.setAttribute('draggable', 'true')}
          onMouseUp={() => item.current?.removeAttribute('draggable')}
          onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); onMove(i, i + (e.key === 'ArrowUp' ? -1 : 1)); } }}
          onDragStart={(e) => { e.dataTransfer.setData('text/x-task', String(i)); e.dataTransfer.effectAllowed = 'move'; }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
        </button>
        {open
          ? <input className="rubric-title" value={c.title} onChange={(e) => onChange('title', e.target.value)} placeholder={`Задача ${i + 1}, например №164п`} aria-label="Номер или название задачи" autoFocus={!c.title && count > 1} />
          : <button type="button" className="rubric-toggle" aria-expanded={false} onClick={onToggle}>
            <strong>{label}</strong>
            <span>{[preview, n ? `${n} ${plural(n, 'критерий', 'критерия', 'критериев')}` : 'критериев нет'].filter(Boolean).join(' · ')}</span>
          </button>}
        {!open && !c.solution.trim() && <span className="rubric-flag">Нет решения</span>}
        <label className="rubric-points"><input type="number" min="0.25" step="0.25" value={c.max_points}
          onChange={(e) => onChange('max_points', e.target.value)} aria-label={`Баллы за ${label}`} /><span>б.</span></label>
        <div className="crit-tools">
          <button type="button" className="icon-btn" onClick={onToggle} aria-expanded={open} aria-label={open ? `Свернуть ${label}` : `Развернуть ${label}`}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          {open && <button type="button" className="icon-btn" onClick={onRemove} aria-label={`Удалить ${label}`}><Icon name="trash" /></button>}
        </div>
      </div>
      {open && <div className="rubric-item-body">
        <Field label="Правильные решения" hint="Видят только сотрудники.">
          <AutoTextarea value={c.solution} onChange={(e) => onChange('solution', e.target.value)}
            placeholder={'Ответ: вывод неверен\nХод решения, контрпример или второй способ'} />
        </Field>
        <div className="field">
          <label className="field-label" htmlFor={`crit-${i}`}>Критерии</label>
          <CriteriaEditor id={`crit-${i}`} value={c.description} onChange={(v) => onChange('description', v)} />
        </div>
      </div>}
    </div>
  );
}

export default function AssignmentEditor({ ctx, aid }) {
  const { toast } = useApp();
  const [form, setForm] = useState(() => aid ? null : emptyForm());
  const [locked, setLocked] = useState(false);
  const [status, setStatus] = useState('draft');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const [saved, setSaved] = useState(null);
  const [attachments, setAttachments] = useState([]);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [removed, setRemoved] = useState([]);
  const [expandedCriteria, setExpandedCriteria] = useState(() => new Set([0]));

  useEffect(() => {
    if (!aid) return;
    let cancelled = false;
    api(`/assignments/${aid}`).then((a) => {
      if (cancelled) return;
      setSaved(a);
      setAttachments(a.files);
      setForm({
        type: a.type, ...splitAssignmentTitle(a.title, a.type), description: a.description || '', grading_format: a.grading_format,
        max_score: a.max_score, submission_deadline: a.submission_deadline, review_deadline: a.review_deadline,
        criteria: a.criteria.map((c) => ({ id: c.id, title: c.title, max_points: c.max_points, description: c.description || '', solution: c.solution || '' })),
        questions: a.questions.map((q) => ({ type: q.type, text: q.text, options: q.options, is_required: !!q.is_required })),
      });
      const missing = a.criteria.findIndex((c) => !c.solution);
      setExpandedCriteria(new Set([missing >= 0 ? missing : 0]));
      setLocked(a.has_submissions);
      setStatus(a.status);
    }).catch((err) => { if (!cancelled) setError(err); });
    return () => { cancelled = true; };
  }, [aid]);

  if (!form) return error ? <ErrorBox error={error} /> : <Loading />;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setCrit = (i, k, v) => setForm({ ...form, criteria: form.criteria.map((c, j) => (j === i ? { ...c, [k]: v } : c)) });
  const setQ = (i, k, v) => setForm({ ...form, questions: form.questions.map((q, j) => (j === i ? { ...q, [k]: v } : q)) });
  const moveCrit = (from, to) => {
    if (to < 0 || to >= form.criteria.length || from === to) return;
    const next = [...form.criteria];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setForm({ ...form, criteria: next });
    setExpandedCriteria((open) => new Set([...open].map((i) => (i === from ? to : from < to && i > from && i <= to ? i - 1 : from > to && i >= to && i < from ? i + 1 : i))));
  };
  const removeCrit = (i) => {
    setForm({ ...form, criteria: form.criteria.filter((_, j) => j !== i) });
    setExpandedCriteria((open) => new Set([...open].filter((j) => j !== i).map((j) => (j > i ? j - 1 : j))));
  };
  const isEmptyTask = (c) => !c.title.trim() && !c.description.trim() && !c.solution.trim();
  const tasks = form.criteria.filter((c) => !isEmptyTask(c));
  const byCriteria = form.grading_format === 'by_criteria';
  const sum = Math.round(tasks.reduce((s, c) => s + (Number(c.max_points) || 0), 0) * 100) / 100;
  const total = byCriteria ? sum : Number(form.max_score);
  const over = byCriteria ? sum > 10 : sum > Number(form.max_score);
  const badPoints = tasks.some((c) => !(Number(c.max_points) > 0));
  const noSolution = form.criteria.map((c, i) => (isEmptyTask(c) || c.solution.trim() ? null : c.title.trim() || `Задача ${i + 1}`)).filter(Boolean);

  const title = form.number.trim() ? `${TYPE_NAME[form.type]} ${form.number.trim()} · ${form.topic.trim()}` : form.topic.trim();
  const publicLink = saved?.form && status !== 'draft' ? `#/f/${saved.form.token}` : null;
  const sections = [['editor-main', 'Основное'], ['editor-criteria', `Задачи и критерии · ${tasks.length}`], ['editor-form', 'Форма сдачи']];
  const invalid = !/^\d*$/.test(form.number.trim()) || !form.topic.trim() || !form.submission_deadline || !form.review_deadline ||
    form.review_deadline <= form.submission_deadline || over || badPoints || (byCriteria && (!tasks.length || !(sum > 0)));

  const save = async (publish) => {
    if (busy || invalid) return;
    const { number, topic, ...fields } = form;
    const original = saved && splitAssignmentTitle(saved.title, saved.type);
    const unchanged = original && number === original.number && topic === original.topic && form.type === saved.type;
    setError(null);
    setBusy(true);
    const payload = {
      ...fields,
      title: unchanged ? saved.title : title,
      max_score: total,
      criteria: form.criteria.map((c, i) => ({ c, i })).filter(({ c }) => !isEmptyTask(c))
        .map(({ c, i }) => ({ ...c, title: c.title.trim() || `Задача ${i + 1}`, max_points: Number(c.max_points) })),
      questions: form.questions.map((q) => ({
        ...q,
        options: q.type === 'choice' ? (Array.isArray(q.options) ? q.options : String(q.options || '').split(/\n|;/)).map((o) => o.trim()).filter(Boolean) : null,
      })),
    };
    if (locked) delete payload.questions;
    try {
      let id = saved?.id;
      let updated;
      if (id) {
        updated = await api(`/assignments/${id}`, { method: 'PUT', body: payload });
      } else {
        const created = await api(`/courses/${ctx.courseId}/assignments`, { method: 'POST', body: payload });
        id = created.id;
        setSaved({ id, type: form.type, title: payload.title });
        if (pendingFiles.length || publish) updated = await api(`/assignments/${id}`);
      }
      if (updated) {
        setSaved(updated);
        setForm((current) => ({
          ...current,
          criteria: updated.criteria.map((criterion) => ({ ...criterion, description: criterion.description || '', solution: criterion.solution || '' })),
        }));
      }
      if (pendingFiles.length) {
        const data = new FormData();
        pendingFiles.forEach((file) => data.append('files', file));
        const uploaded = await api(`/assignments/${id}/files`, { method: 'POST', form: data });
        setAttachments(uploaded.files);
        setPendingFiles([]);
      }
      for (const fileId of removed) {
        const result = await api(`/assignments/${id}/files/${fileId}`, { method: 'DELETE' });
        setAttachments(result.files);
        setRemoved((current) => current.filter((value) => value !== fileId));
      }
      if (publish) await api(`/assignments/${id}/publish`, { method: 'POST' });
      toast(publish ? 'Задание опубликовано' : status === 'draft' ? 'Черновик сохранён' : 'Изменения сохранены');
      navigate(`${ctx.base}/a/${id}`);
    } catch (e) {
      setError(e);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="editor assignment-editor">
      <a className="back" href={`${ctx.base}/assignments`}>← Все задания</a>
      <header className="assignment-editor-head">
        <h2>{aid ? saved.title : 'Новое задание'}</h2>
        <Badge tone={A_TONE[status]}>{A_STATUS[status]}</Badge>
      </header>
      <ErrorBox error={error} />
      <fieldset className="assignment-editor-layout" disabled={busy}>
        <div className="assignment-editor-fields">
          <section id="editor-main"><Card title="Основное">
            <div className="assignment-identity">
              <Field label="Тип">
                <select value={form.type} onChange={set('type')}>
                  {Object.entries(TYPE_NAME).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                </select>
              </Field>
              <Field label="Номер"><input value={form.number} onChange={set('number')} inputMode="numeric" pattern="[0-9]*" placeholder="4" /></Field>
              <Field label="Тема"><input value={form.topic} onChange={set('topic')} placeholder="Рекуррентные соотношения" /></Field>
            </div>
            {title && <p className="muted small assignment-title-preview">Студенты увидят <strong>{title}</strong></p>}
            <Field label="Текст условия">
              <textarea rows={4} value={form.description} onChange={set('description')} placeholder="Условие, инструкции и материалы для студентов" />
            </Field>
            <div className="assignment-attachments">
              {attachments.map((file) => (
                <div className="assignment-attachment" key={file.id}>
                  <a href={fileUrl(file.id)} target="_blank" rel="noreferrer">{file.name}</a>
                  <span className="muted small">{fmtSize(file.size_bytes)}</span>
                  <Button kind="ghost" small onClick={() => setRemoved((ids) => ids.includes(file.id) ? ids.filter((id) => id !== file.id) : [...ids, file.id])}>
                    {removed.includes(file.id) ? 'Отменить удаление' : 'Удалить'}
                  </Button>
                </div>
              ))}
              {pendingFiles.map((file, i) => (
                <div className="assignment-attachment" key={i}>
                  <span>{file.name}</span><span className="muted small">{fmtSize(file.size)}</span>
                  <Button kind="ghost" small onClick={() => setPendingFiles((files) => files.filter((_, index) => i !== index))}>Убрать</Button>
                </div>
              ))}
              <label className="assignment-file-picker">
                Прикрепить файлы условия
                <input type="file" multiple onChange={(e) => {
                  const selected = Array.from(e.target.files);
                  setPendingFiles((files) => [...files, ...selected]);
                  e.target.value = '';
                }} />
              </label>
            </div>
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
          </Card></section>

          <section id="editor-criteria"><Card title="Задачи и критерии" actions={byCriteria
            ? <span className={over ? 'text-error' : 'rubric-total'}>Итого за {TYPE_NAME[form.type]}: <strong>{fmtScore(sum)} {plural(Math.round(sum), 'балл', 'балла', 'баллов')}</strong></span>
            : <span className="rubric-total">Общая оценка</span>}>
            <div className="rubric-format" role="radiogroup" aria-label="Как оценивается задание">
              {[['by_criteria', 'По задачам'], ['overall', 'Общая оценка']].map(([value, label]) => (
                <label key={value} className={form.grading_format === value ? 'is-active' : ''}>
                  <input type="radio" name="grading_format" value={value} checked={form.grading_format === value} onChange={set('grading_format')} />{label}
                </label>
              ))}
              {!byCriteria && <label className="rubric-max">Максимум
                <input type="number" min="0.5" max="10" step="0.5" value={form.max_score} onChange={set('max_score')} aria-label="Максимальная оценка" />
              </label>}
            </div>
            <p className="muted small rubric-intro">{byCriteria
              ? 'Каждая задача оценивается отдельно, итог за задание — сумма баллов. Критерии пишите свободным текстом, как в документе.'
              : 'Проверяющий ставит одну оценку. Задачи и критерии ниже — подсказка для проверки.'}</p>
            <div className="assignment-rubric">
              {form.criteria.map((c, i) => <RubricTask key={c.id || `n${i}`} c={c} i={i} count={form.criteria.length}
                open={expandedCriteria.has(i)} onToggle={() => setExpandedCriteria((current) => { const next = new Set(current); next.has(i) ? next.delete(i) : next.add(i); return next; })}
                onChange={(k, v) => setCrit(i, k, v)} onMove={moveCrit} onRemove={() => removeCrit(i)} />)}
            </div>
            <div className="rubric-foot">
              <Button kind="secondary" small onClick={() => { const index = form.criteria.length; setForm({ ...form, criteria: [...form.criteria, { title: '', max_points: 1, description: '', solution: '' }] }); setExpandedCriteria(new Set([index])); }}>+ Добавить задачу</Button>
              {over && <span className="text-error small">{byCriteria ? 'Сумма за задание — не больше 10 баллов.' : 'Сумма баллов по задачам больше максимальной оценки.'}</span>}
            </div>
          </Card></section>

          <section id="editor-form"><Card title="Форма сдачи" actions={publicLink &&
            <a href={publicLink} target="_blank" rel="noreferrer">Как видит студент →</a>}>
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
          </Card></section>
        </div>
        <aside className="assignment-editor-side">
          <Card title={status === 'draft' ? 'Черновик задания' : status === 'published' ? 'Задание опубликовано' : A_STATUS[status]}>
            <p className="muted small">{status === 'draft'
              ? 'Черновик видят только сотрудники. Студенты увидят задание после публикации.'
              : status === 'published'
                ? 'Студенты видят задание. Правки критериев сохранятся в истории, ассистенты получат уведомление.'
                : 'Приём работ закрыт. Правки критериев сохранятся в истории.'}</p>
            <dl>
              <dt>Сдача</dt><dd>{fmtDateTime(form.submission_deadline)}</dd>
              <dt>Проверка</dt><dd>{fmtDateTime(form.review_deadline)}</dd>
              <dt>Задач</dt><dd>{tasks.length}</dd>
              <dt>Максимум</dt><dd>{fmtScore(total)} {plural(Math.round(total), 'балл', 'балла', 'баллов')}</dd>
            </dl>
            {over && <p className="side-problem is-error">{byCriteria ? 'Сумма по задачам больше 10 баллов.' : 'Сумма по задачам больше максимальной оценки.'}</p>}
            {badPoints && <p className="side-problem is-error">У каждой задачи баллы должны быть больше нуля.</p>}
            {noSolution.length > 0 && <p className="side-problem">Нет правильного решения: {noSolution.join(', ')}</p>}
            {form.submission_deadline && form.review_deadline && form.review_deadline <= form.submission_deadline &&
              <p className="text-error small">Дедлайн проверки должен быть позже дедлайна сдачи.</p>}
            <div className="stack">
              {status === 'draft' && <Button onClick={() => save(true)} disabled={busy || invalid}>Опубликовать</Button>}
              <Button kind={status === 'draft' ? 'secondary' : 'primary'} onClick={() => save(false)} disabled={busy || invalid}>
                {busy ? 'Сохраняем…' : status === 'draft' ? 'Сохранить черновик' : 'Сохранить изменения'}
              </Button>
              {publicLink && <LinkButton href={publicLink} target="_blank" rel="noreferrer">Открыть форму сдачи</LinkButton>}
            </div>
          </Card>
          <nav aria-label="Разделы редактора" className="assignment-editor-nav">
            {sections.map(([id, label]) => <button type="button" key={id}
              onClick={() => document.getElementById(id)?.scrollIntoView({ block: 'start' })}>{label}</button>)}
            {!!saved?.changes?.length && <a href={`${ctx.base}/a/${saved.id}`}>История критериев</a>}
          </nav>
        </aside>
      </fieldset>
    </div>
  );
}
