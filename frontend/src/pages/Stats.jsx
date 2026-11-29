import { Fragment, useState } from 'react';
import { ROLE, fmtDateTime, fmtScore, useLoad } from '../lib';
import { Badge, Button, Card, Empty, ErrorBox, Loading } from '../ui';

function Deviation({ value }) {
  if (value === null || value === undefined) return <span className="muted">—</span>;
  const text = `${value > 0 ? '+' : ''}${fmtScore(value)}`;
  return <span title="Средняя разница со средними баллами по тем же заданиям">{text}</span>;
}

function Progress({ ctx, qs }) {
  const { data } = useLoad(`/courses/${ctx.courseId}/progress?${qs}`);
  if (!data) return null;
  const items = data.items.filter((a) => a.reviewers.length || a.undistributed);
  if (!items.length) return null;
  return (
    <Card title="Прогресс проверки">
      {items.map((a) => (
        <div key={a.id} className="progress-block">
          <div className="progress-head">
            <strong>{a.title}</strong>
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
  const [f, setF] = useState({ assignment_id: '', group_id: '' });
  const [expanded, setExpanded] = useState(null);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/stats?${qs}`);
  const { data: alist } = useLoad(`/courses/${ctx.courseId}/assignments`);
  const set = (k) => (e) => { setExpanded(null); setF({ ...f, [k]: e.target.value }); };

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Статистика по ассистентам</h2>

        </div>
        </div>
      <Card title="Фильтры статистики проверок">
        <div className="stats-filters"><label>Задание
          <select value={f.assignment_id} onChange={set('assignment_id')} aria-label="Задание">
            <option value="">Все задания</option>
            {(alist?.items || []).filter((a) => a.status !== 'draft').map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
          </label><label>Группа студентов<select value={f.group_id} onChange={set('group_id')} aria-label="Группа">
            <option value="">Все группы</option>
            {ctx.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select></label>
        </div>
      </Card>
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && !loading && (
        !data.reviewers.some(r => r.assigned) ? <Empty title="Проверенных работ пока нет">Статистика появится после первых проверок.</Empty> : (
          <Card title={`Проверено работ: ${data.reviewed} · средняя оценка ${fmtScore(data.overall_avg)}`}>
            <div className="table-wrap">
              <table className="table stats-table">
                <thead>
                  <tr><th>Проверяющий</th><th className="num">Получено<br />работ</th><th className="num">Проверка<br />завершена</th>
                    <th className="num">Средний балл<br />за работу</th><th className="num">Разница со средним<br />по заданию</th>
                    <th className="num">Среднее время<br />на работу</th><th className="num">Медиана времени<br />на работу</th><th /></tr>
                </thead>
                <tbody>
                  {data.reviewers.map((r) => (
                    <Fragment key={r.member_id}><tr>
                      <td>{r.full_name} <span className="muted small">{ROLE[r.role].toLowerCase()}</span>
                        {r.flag && <div><span className="small muted">заметное отклонение</span></div>}</td>
                      <td className="num">{r.assigned}</td>
                      <td className="num">{r.done}{r.pending > 0 && <span className="muted small"> · в очереди {r.pending}</span>}</td>
                      <td className="num">{fmtScore(r.avg_score)}</td>
                      <td className="num"><Deviation value={r.deviation} /></td>
                      <td className="num">{r.avg_minutes !== null ? `${r.avg_minutes} мин` : '—'}</td>
                      <td className="num">{r.median_minutes !== null ? `${r.median_minutes} мин` : '—'}</td>
                      <td>{r.assigned > 0 && (
                        <Button kind="secondary" small aria-expanded={expanded === r.member_id} onClick={() => setExpanded(expanded === r.member_id ? null : r.member_id)}>{expanded === r.member_id ? 'Скрыть работы' : 'Посмотреть работы'}</Button>)}</td>
                    </tr>
                    {expanded === r.member_id && <tr><td colSpan={8}><ul className="plain-list">
                      {r.works.map(w => <li key={w.submission_id}><a href={`${ctx.base}/s/${w.submission_id}`}>{w.student} · {w.assignment_title}</a>
                        {' · '}{w.status === 'done' ? fmtScore(w.score) + ' балл.' : 'Проверка не завершена'}</li>)}
                    </ul></td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      )}
      <Progress key={qs} ctx={ctx} qs={qs} />
    </div>
  );
}
