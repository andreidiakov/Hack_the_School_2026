import { useEffect, useState } from 'react';
import { api, fileUrl } from '../api';
import { REVIEW_STATUS, REVIEW_TONE, fmtDateTime, fmtScore, fmtSize, navigate } from '../lib';
import { Alert, Badge, Button, Card, ErrorBox, FileList, Loading, useApp } from '../ui';
import { AutoTextarea, parseCriteria, penaltyNote, suggestScore } from '../rubric';

function Preview({ file }) {
  if (file.mime_type?.startsWith('image/')) {
    return <img className="preview-img" src={fileUrl(file.id)} alt={file.name} />;
  }
  if (file.mime_type === 'application/pdf') {
    return <iframe className="preview-pdf" src={fileUrl(file.id)} title={file.name} />;
  }
  if (file.mime_type?.startsWith('text/')) return <TextPreview file={file} />;
  return null;
}

function TextPreview({ file }) {
  const [text, setText] = useState(null);
  useEffect(() => {
    fetch(fileUrl(file.id)).then((r) => r.text()).then((t) => setText(t.slice(0, 20000))).catch(() => setText(''));
  }, [file.id]);
  if (text === null) return null;
  return <pre className="preview-text">{text}</pre>;
}

export function HiddenComments({ sid, items: initial }) {
  const { toast } = useApp();
  const [items, setItems] = useState(initial);
  const [text, setText] = useState('');
  const add = async () => {
    if (!text.trim()) return;
    try {
      const r = await api(`/submissions/${sid}/hidden-comments`, { method: 'POST', body: { text } });
      setItems(r.items);
      setText('');
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Card title="Скрытые комментарии" className="card-hidden">
      <p className="muted small">Видят только преподаватели и ассистенты. Студенту не показываются.</p>
      {items.map((h) => (
        <div key={h.id} className="hidden-note"><strong>{h.author}</strong> <span className="muted small">{fmtDateTime(h.created_at)}</span><div>{h.text}</div></div>
      ))}
      <div className="inline">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Например: похоже на списанное" aria-label="Скрытый комментарий" />
        <Button kind="secondary" small onClick={add}>Добавить</Button>
      </div>
    </Card>
  );
}

const fmtDay = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' });
const shortTitle = (a) => `${a.type_name} ${a.title.replace(/^(ДЗ|МКР|КР)\s*/, '')}`;
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')));

/** Какие строки штрафов уже отмечены: их текст есть в комментарии к задаче (так отметки переживают перезагрузку). */
function checkedFromComment(c, comment) {
  const set = new Set();
  parseCriteria(c.description).forEach((l, i) => {
    if (['minus', 'zero', 'cap'].includes(l.kind) && comment.includes(penaltyNote(l))) set.add(i);
  });
  return set;
}

function TaskGrading({ c, item, checked, editable, onToggle, onChange }) {
  const lines = parseCriteria(c.description);
  const pts = num(item.points);
  const over = pts !== null && (Number.isNaN(pts) || pts < 0 || pts > c.max_points);
  const hint = lines.some((l) => l.kind !== 'text') ? suggestScore(c.description, checked, c.max_points) : null;
  return (
    <div className="rv-task">
      <h3>{c.title}</h3>
      {c.solution && <p className="rv-solution">{!/^\s*ответ\s*:/i.test(c.solution) && <span>Решение: </span>}{c.solution}</p>}
      {hint !== null && <div className="rv-crit-head"><span>Отметьте, что есть в работе — балл посчитается</span><span>по критериям: {fmtScore(hint)}</span></div>}
      <div className="rv-crit">
        {lines.map((l, i) => {
          if (!l.token && !l.rest.trim()) return null;
          if (l.kind === 'text') return <p key={i} className="rv-crit-note">{l.rest.trim()}</p>;
          if (l.kind === 'block') return (
            <div key={i} className="rv-crit-block"><span className="crit-tok crit-block">{l.token.trim()}</span><b>{l.rest.replace(/^\s*(?:[—–\-:]\s*)?/, '')}</b></div>
          );
          const on = checked.has(i);
          return (
            <button type="button" key={i} disabled={!editable} aria-pressed={on} onClick={() => onToggle(i, l)}
              className={`rv-crit-row${l.indent ? ' is-indent' : ''}${on ? ` is-on is-${l.kind}` : ''}`}>
              <span className={`crit-tok crit-${l.kind}`}>{l.token.replace(/\s+/g, ' ').trim()}</span>
              <span>{l.rest.replace(/^\s*(?:[—–\-:]\s*)?/, '')}</span>
            </button>
          );
        })}
      </div>
      <label className="rv-field">
        <span>Комментарий студенту <small>· по задаче</small></span>
        <AutoTextarea disabled={!editable} value={item.comment} onChange={(e) => onChange('comment', e.target.value)}
          placeholder="Что не так и почему — студент увидит это в карточке работы" />
        {editable && hint !== null && <small>Отмеченные штрафы добавляются сюда сами — можно дописать своими словами</small>}
      </label>
      <label className={`rv-score${over ? ' is-error' : ''}`}>
        <span>Балл за задачу</span>
        <input inputMode="decimal" disabled={!editable} value={item.points ?? ''} onChange={(e) => onChange('points', e.target.value)} aria-invalid={over} />
        <span>из {fmtScore(c.max_points)}</span>
        {over && <em>не больше {fmtScore(c.max_points)}</em>}
      </label>
    </div>
  );
}

export default function Review({ ctx, rid }) {
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [items, setItems] = useState({});
  const [checks, setChecks] = useState({});
  const [score, setScore] = useState('');
  const [comment, setComment] = useState('');
  const [showComment, setShowComment] = useState(false);
  const [current, setCurrent] = useState(0);
  const [tab, setTab] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState('saved');
  const [dirty, setDirty] = useState(0);
  const [queue, setQueue] = useState([]);

  useEffect(() => {
    setData(null);
    api(`/reviews/${rid}`).then((d) => {
      setData(d);
      const map = {};
      const checkMap = {};
      d.assignment.criteria.forEach((c) => { map[c.id] = { points: '', comment: '' }; });
      d.items.forEach((i) => { map[i.criterion_id] = { points: i.points ?? '', comment: i.comment || '' }; });
      d.assignment.criteria.forEach((c) => { checkMap[c.id] = checkedFromComment(c, map[c.id].comment); });
      setItems(map);
      setChecks(checkMap);
      setScore(d.review.score ?? '');
      setComment(d.review.comment || '');
      setShowComment(!!d.review.comment);
      const firstOpen = d.assignment.criteria.findIndex((c) => map[c.id].points === '' || map[c.id].points === null);
      setCurrent(firstOpen >= 0 ? firstOpen : 0);
      setTab(d.submission.files[0]?.id ?? 'task');
      setSaveState('saved');
    }).catch(setError);
    api(`/courses/${ctx.courseId}/my-reviews?status=todo`).then((q) => setQueue(q.items.map((x) => x.id))).catch(() => setQueue([]));
  }, [rid, ctx.courseId]);

  const byCriteria = data?.assignment.grading_format === 'by_criteria';
  const payload = () => ({
    comment,
    score: byCriteria ? undefined : score,
    items: byCriteria ? data.assignment.criteria.map((c) => ({ criterion_id: c.id, points: items[c.id]?.points ?? '', comment: items[c.id]?.comment || null })) : [],
  });
  const invalid = data && (byCriteria
    ? data.assignment.criteria.some((c) => { const v = num(items[c.id]?.points); return v !== null && (Number.isNaN(v) || v < 0 || v > c.max_points); })
    : (num(score) !== null && (Number.isNaN(num(score)) || num(score) < 0 || num(score) > data.assignment.max_score)));

  // черновик сохраняется сам через секунду после правки
  useEffect(() => {
    if (!dirty || !data?.editable || invalid) return undefined;
    setSaveState('pending');
    const t = setTimeout(async () => {
      setSaveState('saving');
      try { await api(`/reviews/${rid}`, { method: 'PUT', body: { ...payload(), finish: false } }); setSaveState('saved'); }
      catch (e) { setSaveState('error'); toast(e.message, 'error'); }
    }, 1000);
    return () => clearTimeout(t);
  }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { review, assignment: a, submission: s } = data;
  const crit = a.criteria;
  const touch = () => setDirty((n) => n + 1);
  const total = byCriteria ? crit.reduce((sum, c) => sum + (num(items[c.id]?.points) || 0), 0) : num(score) || 0;
  const scoredCount = crit.filter((c) => num(items[c.id]?.points) !== null).length;
  const c = crit[current];
  const setItem = (cid, k, v) => { setItems((all) => ({ ...all, [cid]: { ...all[cid], [k]: v } })); touch(); };

  const toggle = (task, i, line) => {
    const next = new Set(checks[task.id]);
    const on = !next.has(i);
    on ? next.add(i) : next.delete(i);
    setChecks({ ...checks, [task.id]: next });
    const item = items[task.id];
    let text = item.comment;
    if (['minus', 'zero', 'cap'].includes(line.kind)) {
      const note = penaltyNote(line);
      text = on ? (text.includes(note) ? text : [text.trim(), note].filter(Boolean).join('\n'))
        : text.split('\n').filter((row) => row.trim() !== note).join('\n');
    }
    setItems((all) => ({ ...all, [task.id]: { comment: text, points: suggestScore(task.description, next, task.max_points) } }));
    touch();
  };

  const finish = async () => {
    setBusy(true);
    try {
      await api(`/reviews/${rid}`, { method: 'PUT', body: { ...payload(), finish: true } });
      toast(`Проверка завершена: ${fmtScore(total)} из ${fmtScore(a.max_score)}`);
      const { review_id: next } = await api(`/courses/${ctx.courseId}/my-reviews/next`);
      navigate(next ? `${ctx.base}/r/${next}` : `${ctx.base}/queue`);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const pos = queue.indexOf(review.id);
  const prevWork = pos > 0 ? queue[pos - 1] : null;
  const nextWork = pos >= 0 && pos < queue.length - 1 ? queue[pos + 1] : null;
  const answers = s.answers.filter((x) => x.value);
  const file = s.files.find((f) => f.id === tab);
  const isLast = !byCriteria || current === crit.length - 1;
  const allScored = !byCriteria || scoredCount === crit.length;

  return (
    <div className="rv">
      <header className="rv-head">
        <a className="back" href={`${ctx.base}/queue`}>← Очередь</a>
        <div className="rv-title">
          <h2>{s.student}{s.group_name && <span> · {s.group_name}</span>}</h2>
          {review.kind === 'recheck' && <Badge tone="warn">перепроверка</Badge>}
          <Badge tone={REVIEW_TONE[review.status]}>{REVIEW_STATUS[review.status]}</Badge>
          <p>{shortTitle(a)} · сдана {fmtDateTime(s.submitted_at)} · проверить до {fmtDay.format(new Date(a.review_deadline)).replace('.', '')}</p>
        </div>
        {pos >= 0 && queue.length > 1 && <div className="rv-nav">
          <button type="button" className="icon-btn" aria-label="Предыдущая работа" disabled={!prevWork} onClick={() => navigate(`${ctx.base}/r/${prevWork}`)}>‹</button>
          <span>{pos + 1} из {queue.length}</span>
          <button type="button" className="icon-btn" aria-label="Следующая работа" disabled={!nextWork} onClick={() => navigate(`${ctx.base}/r/${nextWork}`)}>›</button>
        </div>}
      </header>
      {review.kind === 'recheck' && (
        <Alert tone="warn">Это перепроверка: первую оценку не показываем, чтобы она не влияла на вашу. Проверяйте по тем же критериям.</Alert>
      )}
      {a.changes?.length > 0 && (
        <Alert>Критерии обновлялись: {a.changes[0].description} ({fmtDateTime(a.changes[0].changed_at)}, {a.changes[0].author}).</Alert>
      )}

      <div className="rv-layout">
        <div className="rv-work">
          <section className="rv-card" aria-label="Работа студента">
            <div className="rv-tabs" role="tablist">
              {s.files.map((f) => <button type="button" role="tab" key={f.id} aria-selected={tab === f.id} onClick={() => setTab(f.id)}>{f.name}</button>)}
              <button type="button" role="tab" aria-selected={tab === 'task'} onClick={() => setTab('task')}>Условие</button>
              <span className="rv-tabs-gap" />
              {file && <a href={fileUrl(file.id)} target="_blank" rel="noreferrer">Открыть ↗</a>}
            </div>
            {answers.map((x) => <p key={x.question_id} className="rv-answer"><span>{x.question}:</span> {x.value}</p>)}
            <div className="rv-viewer">
              {tab === 'task' ? (
                <div className="rv-task-text">
                  {a.description ? <p className="pre">{a.description}</p> : <p className="muted">Текста условия нет.</p>}
                  <FileList files={a.files} empty="Файлов задания нет" />
                </div>
              ) : file ? (Preview({ file }) || <p className="muted rv-nopreview">Предпросмотра для этого файла нет — <a href={fileUrl(file.id)} target="_blank" rel="noreferrer">откройте его</a>.</p>)
                : <p className="muted rv-nopreview">Файлов нет.</p>}
            </div>
          </section>
          <HiddenComments sid={s.id} items={data.hidden_comments} />
        </div>

        <section className="rv-panel rv-card" aria-label="Оценка">
          {byCriteria && <div className="rv-chips">
            <div>Задачи · оценено {scoredCount} из {crit.length}</div>
            <div role="tablist" aria-label="Задачи">
              {crit.map((t, i) => {
                const v = num(items[t.id]?.points);
                return (
                  <button type="button" role="tab" key={t.id} aria-selected={i === current} onClick={() => setCurrent(i)}
                    className={i === current ? 'is-current' : v !== null ? 'is-done' : ''}>
                    {t.title}<small>{v !== null ? `${fmtScore(v)} / ${fmtScore(t.max_points)}` : '—'}</small>
                  </button>
                );
              })}
            </div>
          </div>}

          <div className="rv-body">
            {byCriteria ? <TaskGrading key={c.id} c={c} item={items[c.id]} checked={checks[c.id] || new Set()} editable={data.editable}
              onToggle={(i, l) => toggle(c, i, l)} onChange={(k, v) => setItem(c.id, k, v)} /> : (
              <div className="rv-task">
                <h3>Общая оценка</h3>
                {crit.length > 0 && <div className="rv-crit">{crit.map((t) => <div key={t.id} className="rv-crit-block"><b>{t.title}</b><span className="muted">до {fmtScore(t.max_points)}</span></div>)}</div>}
                <label className={`rv-score${invalid ? ' is-error' : ''}`}>
                  <span>Оценка</span>
                  <input inputMode="decimal" disabled={!data.editable} value={score} onChange={(e) => { setScore(e.target.value); touch(); }} />
                  <span>из {fmtScore(a.max_score)}</span>
                </label>
              </div>
            )}
            {byCriteria && !showComment && data.editable && <button type="button" className="link-btn rv-add-comment" onClick={() => setShowComment(true)}>+ Общий комментарий ко всей работе</button>}
            {(showComment || !byCriteria) && <label className="rv-field">
              <span>Общий комментарий <small>· ко всей работе</small></span>
              <AutoTextarea disabled={!data.editable} value={comment} onChange={(e) => { setComment(e.target.value); touch(); }} />
            </label>}
          </div>

          <footer className="rv-foot">
            <div className="rv-total"><small>Итого сейчас</small><b className={total > a.max_score ? 'text-error' : ''}>{fmtScore(total)} <span>из {fmtScore(a.max_score)}</span></b>
              {data.editable && <span className={`rv-save${invalid || saveState === 'error' ? ' text-error' : ''}`}>{invalid ? 'Не сохранено: проверьте баллы' : { saved: 'Черновик сохранён', pending: 'Изменения…', saving: 'Сохраняем…', error: 'Не сохранилось' }[saveState]}</span>}
            </div>
            {data.editable ? <>
              {byCriteria && current > 0 && <button type="button" className="btn btn-secondary" onClick={() => setCurrent(current - 1)}>← Назад</button>}
              {isLast || allScored
                ? <Button onClick={finish} disabled={busy || invalid || !allScored}>{busy ? 'Завершаем…' : 'Завершить проверку'}</Button>
                : <Button onClick={() => setCurrent(current + 1)}>Следующая задача →</Button>}
            </> : <span className="rv-save">Проверка завершена. Изменить оценку можно через ведомость.</span>}
          </footer>
        </section>
      </div>
    </div>
  );
}
