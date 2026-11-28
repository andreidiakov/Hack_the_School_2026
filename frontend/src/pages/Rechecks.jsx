import { useState } from 'react';
import { api } from '../api';
import { REASON_NAME, fmtDateTime, fmtScore, navigate, useLoad } from '../lib';
import { Alert, Badge, Button, Card, Empty, ErrorBox, Field, Loading, useApp } from '../ui';

const STATE = { waiting: ['Ждёт второго проверяющего', 'info'], ready: ['Готово к сравнению', 'warn'], approved: ['Утверждено', 'ok'] };

export function Rechecks({ ctx }) {
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/rechecks`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Перепроверка</h2>
          <p className="muted">Отправить работы можно из статистики (выборка у ассистента с отклонением) или из карточки работы.</p>
        </div>
      </div>
      {data.items.length === 0 ? <Empty title="Перепроверок пока нет" /> : (
        <div className="table-wrap">
          <table className="table clickable">
            <thead><tr><th>Студент</th><th>Задание</th><th>Первая проверка</th><th>Вторая проверка</th><th>Состояние</th><th className="num">Итог</th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id} onClick={() => navigate(`${ctx.base}/rechecks/${r.id}`)}>
                  <td><a href={`${ctx.base}/rechecks/${r.id}`}>{r.student}</a> <span className="muted small">{r.group_name}</span></td>
                  <td>{r.assignment_title}<div className="muted small">{REASON_NAME[r.reason]}, {r.initiated_by_name}</div></td>
                  <td>{r.first_reviewer}: <strong>{r.first_score === null ? 'скрыто' : fmtScore(r.first_score)}</strong></td>
                  <td>{r.second_reviewer}: <strong>{r.second_status === 'done' ? fmtScore(r.second_score) : '…'}</strong></td>
                  <td><Badge tone={STATE[r.state][1]}>{STATE[r.state][0]}</Badge></td>
                  <td className="num">{r.approved_at ? fmtScore(r.final_score) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function RecheckCompare({ ctx, id }) {
  const { toast } = useApp();
  const { data, error, loading, reload } = useLoad(`/rechecks/${id}`);
  const [final, setFinal] = useState('');
  const [comment, setComment] = useState('');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const { first, second, criteria, submission: s, recheck } = data;
  const byId = (r) => Object.fromEntries((r?.items || []).map((i) => [i.criterion_id, i]));
  const f = byId(first);
  const g = byId(second);
  const usedCriteria = criteria.filter((c) => c.is_active || f[c.id] || g[c.id]);

  const approve = async () => {
    try {
      await api(`/rechecks/${id}/approve`, { method: 'POST', body: { final_score: final === '' ? second.score : final, comment } });
      toast('Итоговая оценка утверждена');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div>
      <a className="back" href={`${ctx.base}/rechecks`}>← Перепроверки</a>
      <div className="section-head">
        <div>
          <h2>{s.student} <span className="muted">· {s.group_name}</span></h2>
          <p className="muted">{s.assignment_title} · <a href={`${ctx.base}/s/${s.id}`}>карточка работы</a></p>
        </div>
      </div>
      {data.blind ? (
        <Alert tone="warn">Вы второй проверяющий: первая оценка скрыта, пока вы не завершите проверку. <a href={`${ctx.base}/r/${second.id}`}>Перейти к проверке</a></Alert>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table compare">
              <thead>
                <tr><th>Пункт</th><th>{first.reviewer} <span className="muted small">первая</span></th><th>{second.reviewer} <span className="muted small">вторая</span></th></tr>
              </thead>
              <tbody>
                {s.grading_format === 'by_criteria' && usedCriteria.map((c) => {
                  const a = f[c.id], b = g[c.id];
                  const diff = a && b && a.points !== b.points;
                  return (
                    <tr key={c.id} className={diff ? 'row-diff' : ''}>
                      <td>{c.title} <span className="muted small">до {fmtScore(c.max_points)}</span></td>
                      <td><strong>{fmtScore(a?.points)}</strong>{a?.comment && <div className="small">{a.comment}</div>}</td>
                      <td><strong>{second.status === 'done' ? fmtScore(b?.points) : '…'}</strong>{b?.comment && <div className="small">{b.comment}</div>}</td>
                    </tr>
                  );
                })}
                <tr className="row-total">
                  <td>Итого из {fmtScore(s.max_score)}</td>
                  <td><strong>{fmtScore(first.score)}</strong>{first.comment && <div className="small">{first.comment}</div>}</td>
                  <td><strong>{second.status === 'done' ? fmtScore(second.score) : 'ещё проверяет'}</strong>{second.comment && <div className="small">{second.comment}</div>}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {recheck.approved_at ? (
            <Alert tone="ok">Утверждено {fmtDateTime(recheck.approved_at)}: итоговая оценка {fmtScore(recheck.final_score)}.</Alert>
          ) : data.can_approve ? (
            <Card title="Решение">
              <div className="row">
                <Field label={`Итоговая оценка (из ${fmtScore(s.max_score)})`} hint={`По умолчанию — вторая оценка, ${fmtScore(second.score)}`}>
                  <input type="number" min="0" max={s.max_score} step="0.5" value={final} placeholder={String(second.score)} onChange={(e) => setFinal(e.target.value)} />
                </Field>
                <Field label="Комментарий" wide hint="Попадёт в историю оценки"><input value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              </div>
              <Button onClick={approve}>Утвердить итоговую оценку</Button>
            </Card>
          ) : second.status !== 'done' ? <Alert>Второй проверяющий ещё не закончил.</Alert> : <Alert>Утвердить оценку может преподаватель или старший ассистент.</Alert>}
        </>
      )}
    </div>
  );
}
