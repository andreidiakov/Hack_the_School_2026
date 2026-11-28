import { useEffect, useState } from 'react';
import { api, fileUrl } from '../api';
import { A_STATUS, A_TONE, QTYPE_NAME, TYPE_NAME, fmtDateTime, fmtScore, fmtSize, fromLocalInput, navigate, splitAssignmentTitle, toLocalInput } from '../lib';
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
  criteria: [{ title: 'Решение', max_points: 7, description: '' }, { title: 'Оформление', max_points: 3, description: '' }],
  questions: [{ type: 'file', text: 'Файл с решением', options: null, is_required: true },
    { type: 'text', text: 'Комментарий для проверяющего', options: null, is_required: false }],
});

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
        criteria: a.criteria.map((c) => ({ id: c.id, title: c.title, max_points: c.max_points, description: c.description || '' })),
        questions: a.questions.map((q) => ({ type: q.type, text: q.text, options: q.options, is_required: !!q.is_required })),
      });
      setExpandedCriteria(new Set([Math.min(2, Math.max(0, a.criteria.length - 1))]));
      setLocked(a.has_submissions);
      setStatus(a.status);
    }).catch((err) => { if (!cancelled) setError(err); });
    return () => { cancelled = true; };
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

  const title = form.number.trim() ? `${TYPE_NAME[form.type]} ${form.number.trim()} · ${form.topic.trim()}` : form.topic.trim();
  const publicLink = saved?.form && status !== 'draft' ? `#/f/${saved.form.token}` : null;
  const sections = [['editor-main', 'Основное'], ['editor-criteria', 'Задачи и критерии'], ['editor-form', 'Форма сдачи']];
  const invalid = !/^\d*$/.test(form.number.trim()) || !form.topic.trim() || !form.submission_deadline || !form.review_deadline ||
    form.review_deadline <= form.submission_deadline || over;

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
      max_score: Number(form.max_score),
      criteria: form.criteria.filter((c) => c.title.trim()).map((c) => ({ ...c, max_points: Number(c.max_points) })),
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
          criteria: updated.criteria.map((criterion) => ({ ...criterion, description: criterion.description || '' })),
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

          <section id="editor-criteria"><Card title="Задачи и критерии">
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
              Задачи {form.grading_format === 'overall' && <span className="muted small">— критерии можно оставить как подсказку</span>}
            </h4>
            <p className="muted small rubric-intro">Каждая задача оценивается отдельно. Раскройте задачу, чтобы добавить правильное решение и критерии.</p>
            <div className="crit-editor assignment-rubric">
              {form.criteria.map((c, i) => (
                <div className={`rubric-item${expandedCriteria.has(i) ? ' is-open' : ''}`} key={c.id || `n${i}`}>
                  <div className="rubric-item-head">
                    <span className="crit-num">⠿</span>
                    <button type="button" className="rubric-toggle" aria-expanded={expandedCriteria.has(i)}
                      onClick={() => setExpandedCriteria((current) => { const next = new Set(current); next.has(i) ? next.delete(i) : next.add(i); return next; })}>
                      <strong>{c.title || `Пункт ${i + 1}`}</strong>
                      {c.description && <span>{c.description}</span>}
                    </button>
                    <label className="rubric-points"><span>Баллов</span><input type="number" min="0.5" step="0.5" value={c.max_points}
                      onChange={(e) => setCrit(i, 'max_points', e.target.value)} aria-label="Баллы" /></label>
                    <div className="crit-tools">
                      <button type="button" className="icon-btn" onClick={() => moveCrit(i, -1)} aria-label="Выше">↑</button>
                      <button type="button" className="icon-btn" onClick={() => moveCrit(i, 1)} aria-label="Ниже">↓</button>
                      <button type="button" className="icon-btn" onClick={() => setForm({ ...form, criteria: form.criteria.filter((_, j) => j !== i) })} aria-label="Удалить">×</button>
                    </div>
                  </div>
                  {expandedCriteria.has(i) && <div className="rubric-item-body">
                    <Field label="Название критерия">
                      <input value={c.title} onChange={(e) => setCrit(i, 'title', e.target.value)} placeholder="Например, корректность решения" />
                    </Field>
                    <Field label="Правильные решения и критерии" hint="Опишите ход решения, баллы за отдельные шаги и типичные ошибки.">
                      <textarea rows={4} value={c.description} onChange={(e) => setCrit(i, 'description', e.target.value)}
                        placeholder={'Например:\n1 балл — верное решение\n−0,5 — ошибка в выкладках'} />
                    </Field>
                    <span className="muted small">При проверке этот текст увидят ассистенты.</span>
                  </div>}
                </div>
              ))}
            </div>
            <div className="crit-foot rubric-foot">
              <Button kind="ghost" small onClick={() => { const index = form.criteria.length; setForm({ ...form, criteria: [...form.criteria, { title: '', max_points: 1, description: '' }] }); setExpandedCriteria(new Set([index])); }}>+ Добавить задачу</Button>
              <span className={over ? 'text-error' : 'muted'}>Сумма: {fmtScore(sum)} из {fmtScore(form.max_score)}</span>
            </div>
            {aid && status !== 'draft' && <Alert tone="warn">Задание опубликовано: изменения критериев попадут в историю, ассистенты получат уведомление.</Alert>}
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
            <p className="muted small">Студенты видят задание. Правки критериев сохраняются в истории.</p>
            <dl>
              <dt>Сдача</dt><dd>{fmtDateTime(form.submission_deadline)}</dd>
              <dt>Проверка</dt><dd>{fmtDateTime(form.review_deadline)}</dd>
              <dt>Задач</dt><dd>{form.criteria.filter((c) => c.title.trim()).length}</dd>
              <dt>Максимум</dt><dd>{fmtScore(form.max_score)} баллов</dd>
            </dl>
            {over && <p className="text-error small">Сумма критериев превышает максимальный балл.</p>}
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
