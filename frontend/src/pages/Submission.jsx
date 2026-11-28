import { useState } from 'react';
import { api } from '../api';
import { REASON_NAME, REVIEW_STATUS, ROLE, SUB_STATUS, SUB_TONE, fmtDateTime, fmtScore, useLoad } from '../lib';
import { Alert, Badge, Button, Card, Contacts, ErrorBox, Field, FileList, Loading, Modal, useApp } from '../ui';
import { HiddenComments } from './Review';

function Answers({ s }) {
  return (
    <Card title="Работа">
      <p className="muted small">Сдана {fmtDateTime(s.submitted_at)}</p>
      {s.answers.filter((a) => a.value).map((a) => (
        <div key={a.question_id} className="answer"><span className="muted small">{a.question}</span><div className="pre">{a.value}</div></div>
      ))}
      <FileList files={s.files} />
    </Card>
  );
}

function ItemsTable({ items }) {
  if (!items?.length) return null;
  return (
    <table className="table compact">
      <thead><tr><th>Пункт</th><th className="num">Баллы</th><th>Комментарий</th></tr></thead>
      <tbody>
        {items.map((i) => (
          <tr key={i.criterion_id}>
            <td>{i.title}</td>
            <td className="num">{fmtScore(i.points)} / {fmtScore(i.max_points)}</td>
            <td>{i.comment || <span className="muted">—</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StudentView({ s, ctx }) {
  const r = s.review;
  return (
    <div>
      <a className="back" href={ctx.base}>← Мои задания</a>
      <div className="section-head">
        <h2>{s.assignment.type_name}: {s.assignment.title}</h2>
        <Badge tone={SUB_TONE[s.status]}>{SUB_STATUS[s.status]}</Badge>
      </div>
      <div className="grid-2">
        <div>
          <Card title="Оценка">
            {s.final_score !== null ? (
              <div className="score-big">{fmtScore(s.final_score)}<span> из {fmtScore(s.assignment.max_score)}</span></div>
            ) : <p className="muted">Работа ещё не проверена. Проверка до {fmtDateTime(s.assignment.review_deadline)}.</p>}
            {s.grade_change && (
              <Alert tone="warn">
                Оценка изменена {s.grade_change.source === 'recheck' ? 'после перепроверки' : 'преподавателем'} {fmtDateTime(s.grade_change.changed_at)}: {s.grade_change.reason}
              </Alert>
            )}
            {r && (
              <>
                <ItemsTable items={r.items} />
                {r.comment && <p className="pre"><strong>Комментарий: </strong>{r.comment}</p>}
                <p className="small">Проверил(а): <strong>{r.reviewer}</strong> · <Contacts person={r} /></p>
              </>
            )}
          </Card>
          <Card title="Если есть вопрос по оценке">
            <p className="small">Сначала напишите проверяющему. Если не договоритесь — старшему ассистенту:</p>
            {s.seniors.length ? s.seniors.map((p) => (
              <p key={p.full_name} className="small"><strong>{p.full_name}</strong> · <Contacts person={p} /> · {p.email}</p>
            )) : <p className="muted small">Старший ассистент не назначен.</p>}
          </Card>
        </div>
        <Answers s={s} />
      </div>
    </div>
  );
}

function GradeModal({ s, onClose, onDone }) {
  const [score, setScore] = useState(s.final_score ?? '');
  const [reason, setReason] = useState('');
  const [criterion, setCriterion] = useState('');
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await api(`/submissions/${s.id}/grade`, { method: 'POST', body: { new_score: score, reason, criterion_id: criterion ? Number(criterion) : null } });
      onDone('Оценка изменена');
    } catch (e) { setError(e); }
  };
  return (
    <Modal title="Изменить итоговую оценку" onClose={onClose}
      footer={<><Button kind="secondary" onClick={onClose}>Отмена</Button><Button onClick={save}>Сохранить</Button></>}>
      <div className="stack">
        <Field label={`Новая оценка (из ${fmtScore(s.assignment.max_score)})`}>
          <input type="number" min="0" step="0.5" max={s.assignment.max_score} value={score} onChange={(e) => setScore(e.target.value)} />
        </Field>
        <Field label="По какому критерию (необязательно)">
          <select value={criterion} onChange={(e) => setCriterion(e.target.value)}>
            <option value="">—</option>
            {s.criteria.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        <Field label="Причина" hint="Попадёт в историю изменений, студент увидит её в карточке">
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export function RecheckModal({ ctx, submissionIds, fromReviewer, assignmentId, onClose, onDone, exclude }) {
  const { data } = useLoad(`/courses/${ctx.courseId}/members`);
  const [reviewer, setReviewer] = useState('');
  const [count, setCount] = useState(3);
  const [error, setError] = useState(null);
  const staff = (data?.items || []).filter((m) => m.role !== 'student' && m.is_active && m.id !== exclude);
  const save = async () => {
    try {
      const body = { reviewer_member_id: Number(reviewer), reason: fromReviewer ? 'stats' : 'manual' };
      if (fromReviewer) Object.assign(body, { from_reviewer_member_id: fromReviewer, count: Number(count), assignment_id: assignmentId || null });
      else body.submission_ids = submissionIds;
      const r = await api(`/courses/${ctx.courseId}/rechecks`, { method: 'POST', body });
      if (!r.created) { setError({ message: r.problems.join('; ') || 'Ничего не создано' }); return; }
      onDone(`Отправлено на перепроверку: ${r.created}${r.problems.length ? `. Пропущено: ${r.problems.length}` : ''}`);
    } catch (e) { setError(e); }
  };
  return (
    <Modal title="Отправить на перепроверку" onClose={onClose}
      footer={<><Button kind="secondary" onClick={onClose}>Отмена</Button><Button onClick={save} disabled={!reviewer}>Отправить</Button></>}>
      <div className="stack">
        {fromReviewer && (
          <Field label="Сколько работ взять" hint="Случайные проверенные работы этого ассистента, которые ещё не перепроверяли">
            <input type="number" min="1" max="50" value={count} onChange={(e) => setCount(e.target.value)} />
          </Field>
        )}
        <Field label="Второй проверяющий" hint="Не увидит первую оценку, пока не закончит свою">
          <select value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
            <option value="">Выберите</option>
            {staff.map((m) => <option key={m.id} value={m.id}>{m.full_name} — {ROLE[m.role].toLowerCase()}</option>)}
          </select>
        </Field>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export default function Submission({ ctx, sid }) {
  const { toast } = useApp();
  const { data: s, error, loading, reload } = useLoad(`/submissions/${sid}`);
  const [modal, setModal] = useState(null);
  if (loading && !s) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!ctx.perm.is_staff) return <StudentView s={s} ctx={ctx} />;

  const done = (msg) => { setModal(null); toast(msg); reload(); };
  const primary = s.reviews.find((r) => r.kind === 'primary');
  const pending = s.rechecks.some((r) => !r.approved_at);

  return (
    <div>
      <a className="back" href={ctx.perm.is_manager ? `${ctx.base}/gradebook` : `${ctx.base}/queue`}>← {ctx.perm.is_manager ? 'Ведомость' : 'Очередь'}</a>
      <div className="section-head">
        <div>
          <h2>{s.student} <span className="muted">· {s.group_name}</span></h2>
          <p className="muted">{s.assignment.type_name}: <a href={`${ctx.base}/a/${s.assignment.id}`}>{s.assignment.title}</a> · {s.student_email}</p>
        </div>
        <div className="actions">
          <Badge tone={SUB_TONE[s.status]}>{SUB_STATUS[s.status]}</Badge>
          <span className="score-inline">{fmtScore(s.final_score)} <span className="muted">/ {fmtScore(s.assignment.max_score)}</span></span>
          {s.can_grade && <Button kind="secondary" onClick={() => setModal('grade')}>Изменить оценку</Button>}
          {ctx.perm.can_recheck && primary?.status === 'done' && !pending && <Button onClick={() => setModal('recheck')}>На перепроверку</Button>}
        </div>
      </div>
      <div className="grid-2">
        <div>
          {s.reviews.map((r) => (
            <Card key={r.id} title={`${r.kind === 'recheck' ? 'Перепроверка' : 'Проверка'}: ${r.reviewer}`}
              actions={<Badge tone={r.status === 'done' ? 'ok' : 'info'}>{REVIEW_STATUS[r.status]}</Badge>}>
              <p className="small">
                Оценка: <strong>{fmtScore(r.score)}</strong>
                {r.minutes !== null && <span className="muted"> · проверял(а) {r.minutes} мин</span>}
                {r.finished_at && <span className="muted"> · {fmtDateTime(r.finished_at)}</span>}
              </p>
              <ItemsTable items={r.items} />
              {r.comment && <p className="pre small"><strong>Комментарий: </strong>{r.comment}</p>}
            </Card>
          ))}
          {s.reviews.length === 0 && <Alert>Работа ещё не распределена.</Alert>}
          {s.rechecks.length > 0 && (
            <Card title="Перепроверки">
              {s.rechecks.map((rc) => (
                <p key={rc.id} className="small">
                  {REASON_NAME[rc.reason]} · {rc.approved_at ? `утверждено ${fmtDateTime(rc.approved_at)}: ${fmtScore(rc.final_score)}` : 'ждёт решения'}{' '}
                  <a href={`${ctx.base}/rechecks/${rc.id}`}>сравнить</a>
                </p>
              ))}
            </Card>
          )}
          {s.grade_changes.length > 0 && (
            <Card title="История оценки">
              <ul className="plain-list small">
                {s.grade_changes.map((g) => (
                  <li key={g.id}>{fmtDateTime(g.changed_at)} · {g.author}: {fmtScore(g.old_score)} → <strong>{fmtScore(g.new_score)}</strong>
                    {g.criterion && <> · {g.criterion}</>} · {g.reason}</li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div>
          <Answers s={s} />
          <HiddenComments sid={s.id} items={s.hidden_comments} />
        </div>
      </div>
      {modal === 'grade' && <GradeModal s={s} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'recheck' && <RecheckModal ctx={ctx} submissionIds={[s.id]} exclude={primary?.reviewer_id} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}
