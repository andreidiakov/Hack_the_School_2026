import { useEffect, useState } from 'react';
import { api, fileUrl } from '../api';
import { REVIEW_STATUS, REVIEW_TONE, fmtDateTime, fmtScore, fmtSize, navigate } from '../lib';
import { Alert, Badge, Button, Card, ErrorBox, FileList, Loading, useApp } from '../ui';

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

export default function Review({ ctx, rid }) {
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [items, setItems] = useState({});
  const [score, setScore] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setData(null);
    api(`/reviews/${rid}`).then((d) => {
      setData(d);
      const map = {};
      d.items.forEach((i) => { map[i.criterion_id] = { points: i.points, comment: i.comment || '' }; });
      setItems(map);
      setScore(d.review.score ?? '');
      setComment(d.review.comment || '');
    }).catch(setError);
  }, [rid]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { review, assignment: a, submission: s } = data;
  const byCriteria = a.grading_format === 'by_criteria';
  const total = byCriteria
    ? a.criteria.reduce((sum, c) => sum + (Number(items[c.id]?.points) || 0), 0)
    : Number(score) || 0;
  const setItem = (cid, k, v) => setItems({ ...items, [cid]: { ...(items[cid] || { points: '', comment: '' }), [k]: v } });

  const save = async (finish) => {
    setBusy(true);
    try {
      const body = {
        comment,
        finish,
        score: byCriteria ? undefined : score,
        items: byCriteria ? a.criteria.map((c) => ({ criterion_id: c.id, points: items[c.id]?.points ?? '', comment: items[c.id]?.comment || null })) : [],
      };
      await api(`/reviews/${rid}`, { method: 'PUT', body });
      if (finish) {
        toast(`Проверка завершена: ${fmtScore(total)} из ${fmtScore(a.max_score)}`);
        const { review_id: next } = await api(`/courses/${ctx.courseId}/my-reviews/next`);
        navigate(next ? `${ctx.base}/r/${next}` : `${ctx.base}/queue`);
      } else toast('Черновик сохранён');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <a className="back" href={`${ctx.base}/queue`}>← Очередь</a>
      <div className="section-head">
        <div>
          <h2>{s.student} <span className="muted">· {s.group_name}</span></h2>
          <p className="muted">{a.type_name}: {a.title} · сдана {fmtDateTime(s.submitted_at)}</p>
        </div>
        <div className="actions">
          {review.kind === 'recheck' && <Badge tone="warn">перепроверка</Badge>}
          <Badge tone={REVIEW_TONE[review.status]}>{REVIEW_STATUS[review.status]}</Badge>
        </div>
      </div>
      {review.kind === 'recheck' && (
        <Alert tone="warn">Это перепроверка: первую оценку не показываем, чтобы она не влияла на вашу. Проверяйте по тем же критериям.</Alert>
      )}
      {a.changes?.length > 0 && (
        <Alert>Критерии обновлялись: {a.changes[0].description} ({fmtDateTime(a.changes[0].changed_at)}, {a.changes[0].author}).</Alert>
      )}

      <div className="review-layout">
        <div className="review-work">
          <Card title="Работа студента">
            {s.answers.filter((x) => x.value).map((x) => (
              <div key={x.question_id} className="answer"><span className="muted small">{x.question}</span><div className="pre">{x.value}</div></div>
            ))}
            <FileList files={s.files} empty="Файлов нет" />
            {s.files.map((f) => <Preview key={f.id} file={f} />)}
          </Card>
          <details className="card details">
            <summary>Условие задания</summary>
            {a.description ? <p className="pre">{a.description}</p> : <p className="muted">Текста нет.</p>}
            <FileList files={a.files} empty="Файлов задания нет" />
          </details>
        </div>

        <div className="review-panel">
          <Card title={byCriteria ? 'Оценка по пунктам' : 'Общая оценка'}>
            {byCriteria ? a.criteria.map((c) => (
              <div key={c.id} className="grade-row">
                <div className="grade-head">
                  <strong>{c.title}</strong>
                  <div className="grade-input">
                    <input type="number" min="0" max={c.max_points} step="0.5" disabled={!data.editable}
                      value={items[c.id]?.points ?? ''} onChange={(e) => setItem(c.id, 'points', e.target.value)}
                      aria-label={`Баллы: ${c.title}`} />
                    <span className="muted">/ {fmtScore(c.max_points)}</span>
                  </div>
                </div>
                {c.description && <div className="muted small">{c.description}</div>}
                <input className="grade-comment" disabled={!data.editable} placeholder="Комментарий к пункту — увидит студент"
                  value={items[c.id]?.comment ?? ''} onChange={(e) => setItem(c.id, 'comment', e.target.value)}
                  aria-label={`Комментарий: ${c.title}`} />
              </div>
            )) : (
              <div className="grade-input big">
                <input type="number" min="0" max={a.max_score} step="0.5" disabled={!data.editable} value={score}
                  onChange={(e) => setScore(e.target.value)} aria-label="Оценка" />
                <span className="muted">/ {fmtScore(a.max_score)}</span>
              </div>
            )}
            {!byCriteria && a.criteria.length > 0 && (
              <ul className="plain-list small muted">{a.criteria.map((c) => <li key={c.id}>{c.title} — до {fmtScore(c.max_points)}</li>)}</ul>
            )}
            <label className="field">
              <span className="field-label">Общий комментарий</span>
              <textarea rows={3} disabled={!data.editable} value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
            <div className={`total${total > a.max_score ? ' text-error' : ''}`}>
              Итого: <strong>{fmtScore(total)}</strong> из {fmtScore(a.max_score)}
            </div>
            {data.editable ? (
              <div className="actions">
                <Button kind="secondary" onClick={() => save(false)} disabled={busy}>Сохранить черновик</Button>
                <Button onClick={() => save(true)} disabled={busy}>Завершить проверку</Button>
              </div>
            ) : <p className="muted small">Проверка завершена. Изменить оценку может преподаватель или старший ассистент через ведомость.</p>}
          </Card>
          <HiddenComments sid={s.id} items={data.hidden_comments} />
          {a.files?.length > 0 && <p className="muted small">Файлы задания: {a.files.map((f) => `${f.name} (${fmtSize(f.size_bytes)})`).join(', ')}</p>}
        </div>
      </div>
    </div>
  );
}
