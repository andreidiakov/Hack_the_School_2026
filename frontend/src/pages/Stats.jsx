import { useState } from 'react';
import { ROLE, fmtDateTime, fmtScore, useLoad } from '../lib';
import { Badge, Button, Card, Empty, ErrorBox, Loading, useApp } from '../ui';
import { RecheckModal } from './Submission';

function Deviation({ value }) {
  if (value === null || value === undefined) return <span className="muted">—</span>;
  const tone = Math.abs(value) >= 1 ? (value > 0 ? 'warn' : 'info') : 'muted';
  const text = `${value > 0 ? '+' : ''}${fmtScore(value)}`;
  return <Badge tone={tone} title="Средняя разница с оценками остальных по тем же заданиям">{text}</Badge>;
}

function Progress({ ctx }) {
  const { data } = useLoad(`/courses/${ctx.courseId}/progress`);
  if (!data) return null;
  const items = data.items.filter((a) => a.reviewers.length || a.undistributed);
  if (!items.length) return null;
  return (
    <Card title="Прогресс проверки">
      {items.map((a) => (
        <div key={a.id} className="progress-block">
          <div className="progress-head">
            <strong>{a.type_name}: {a.title}</strong>
            <span className="muted small">проверка до {fmtDateTime(a.review_deadline)}</span>
            {a.undistributed > 0 && <Badge tone="warn">не распределено: {a.undistributed}</Badge>}
          </div>
          {a.reviewers.map((r) => (
            <div key={r.member_id} className="progress-row">
              <span>{r.full_name}</span>
              <div className="bar"><span style={{ width: `${(100 * r.done) / r.assigned}%` }} /></div>
              <span className="small">{r.done} / {r.assigned}</span>
              {r.overdue > 0 && <Badge tone="error">просрочено {r.overdue}</Badge>}
            </div>
          ))}
        </div>
      ))}
    </Card>
  );
}

export default function Stats({ ctx }) {
  const { toast } = useApp();
  const [f, setF] = useState({ assignment_id: '', group_id: '' });
  const [modal, setModal] = useState(null);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/stats?${qs}`);
  const { data: alist } = useLoad(`/courses/${ctx.courseId}/assignments`);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Статистика по ассистентам</h2>
          <p className="muted">Работы распределяются случайно, поэтому разница средних оценок между ассистентами — это разница в строгости проверки.</p>
        </div>
        <div className="actions">
          <select value={f.assignment_id} onChange={set('assignment_id')} aria-label="Задание">
            <option value="">Все задания</option>
            {(alist?.items || []).filter((a) => a.status !== 'draft').map((a) => <option key={a.id} value={a.id}>{a.type_name}: {a.title}</option>)}
          </select>
          <select value={f.group_id} onChange={set('group_id')} aria-label="Группа">
            <option value="">Все группы</option>
            {ctx.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>
      </div>
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        data.reviewed === 0 ? <Empty title="Проверенных работ пока нет">Статистика появится после первых проверок.</Empty> : (
          <Card title={`Проверено работ: ${data.reviewed} · средняя оценка ${fmtScore(data.overall_avg)}`}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Проверяющий</th><th className="num">Назначено</th><th className="num">Проверено</th>
                    <th className="num">Средняя оценка</th><th className="num">Отклонение</th>
                    <th className="num">Время, среднее</th><th className="num">Время, медиана</th><th /></tr>
                </thead>
                <tbody>
                  {data.reviewers.map((r) => (
                    <tr key={r.member_id} className={r.flag ? 'row-flag' : ''}>
                      <td>{r.full_name} <span className="muted small">{ROLE[r.role].toLowerCase()}</span>
                        {r.flag && <div><Badge tone="warn">заметное отклонение</Badge></div>}</td>
                      <td className="num">{r.assigned}</td>
                      <td className="num">{r.done}{r.pending > 0 && <span className="muted small"> (+{r.pending})</span>}</td>
                      <td className="num">{fmtScore(r.avg_score)}</td>
                      <td className="num"><Deviation value={r.deviation} /></td>
                      <td className="num">{r.avg_minutes !== null ? `${r.avg_minutes} мин` : '—'}</td>
                      <td className="num">{r.median_minutes !== null ? `${r.median_minutes} мин` : '—'}</td>
                      <td>{ctx.perm.can_recheck && r.done > 0 && (
                        <Button kind={r.flag ? 'primary' : 'ghost'} small onClick={() => setModal(r)}>На перепроверку</Button>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">
              Отклонение — насколько оценки проверяющего в среднем выше (+) или ниже (−) оценок остальных за те же задания.
              «Заметное» — от {fmtScore(data.flag_threshold)} балла при {data.flag_min_reviews}+ проверках. Медиана времени устойчивее
              среднего: если работу открыли и отложили, среднее раздувается.
            </p>
          </Card>
        )
      )}
      <Progress ctx={ctx} />
      {modal && (
        <RecheckModal ctx={ctx} fromReviewer={modal.member_id} exclude={modal.member_id}
          assignmentId={f.assignment_id ? Number(f.assignment_id) : null}
          onClose={() => setModal(null)} onDone={(msg) => { setModal(null); toast(msg); reload(); }} />
      )}
    </div>
  );
}
