import { useState } from 'react';
import { api } from '../api';
import { REVIEW_STATUS, REVIEW_TONE, fmtDateTime, fmtScore, isPast, navigate, plural, relDeadline, useLoad } from '../lib';
import { Badge, Button, Empty, ErrorBox, Loading, useApp } from '../ui';

export default function Queue({ ctx }) {
  const { toast } = useApp();
  const [f, setF] = useState({ assignment_id: '', status: 'todo', q: '', sort: 'deadline' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/my-reviews?${qs}`);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const next = async () => {
    try {
      const { review_id: rid } = await api(`/courses/${ctx.courseId}/my-reviews/next`);
      if (rid) navigate(`${ctx.base}/r/${rid}`);
      else toast('Непроверенных работ нет');
    } catch (e) { toast(e.message, 'error'); }
  };

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Моя очередь</h2>
          <p className="muted">{data.left ? `Осталось проверить: ${data.left} ${plural(data.left, 'работа', 'работы', 'работ')}` : 'Всё проверено'}</p>
        </div>
        <Button onClick={next} disabled={!data.left}>Проверить следующую</Button>
      </div>

      {data.progress.length > 0 && (
        <div className="progress-cards">
          {data.progress.map((p) => (
            <div key={p.assignment_id} className={`progress-card${p.left && isPast(p.review_deadline) ? ' overdue' : ''}`}>
              <div className="progress-title">{p.title}</div>
              <div className="bar"><span style={{ width: `${p.total ? (100 * p.done) / p.total : 0}%` }} /></div>
              <div className="small">
                {p.done} из {p.total}{p.limit !== null && <span className="muted"> · лимит {p.limit}</span>}
              </div>
              <div className="small muted">проверить до {fmtDateTime(p.review_deadline)} ({relDeadline(p.review_deadline)})</div>
            </div>
          ))}
        </div>
      )}

      <div className="filters">
        <select value={f.assignment_id} onChange={set('assignment_id')} aria-label="Задание">
          <option value="">Все задания</option>
          {data.progress.map((p) => <option key={p.assignment_id} value={p.assignment_id}>{p.title}</option>)}
        </select>
        <select value={f.status} onChange={set('status')} aria-label="Статус">
          <option value="todo">К проверке</option>
          <option value="done">Проверенные</option>
          <option value="recheck">Перепроверки</option>
          <option value="">Все</option>
        </select>
        <input type="search" placeholder="Фамилия студента" value={f.q} onChange={set('q')} aria-label="Поиск по фамилии" />
        <select value={f.sort} onChange={set('sort')} aria-label="Сортировка">
          <option value="deadline">По дедлайну проверки</option>
          <option value="submitted">По дате сдачи</option>
          <option value="name">По фамилии</option>
        </select>
      </div>

      {data.items.length === 0 ? (
        <Empty title="Здесь пусто">Работы появятся после дедлайна сдачи, когда система распределит их между ассистентами.</Empty>
      ) : (
        <div className="card"><div className="table-wrap">
          <table className="table clickable">
            <thead><tr><th>Студент</th><th>Группа</th><th>Задание</th><th>Сдана</th><th>Статус</th><th className="num">Оценка</th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id} onClick={() => navigate(`${ctx.base}/r/${r.id}`)}>
                  <td><a href={`${ctx.base}/r/${r.id}`}>{r.student}</a> {r.kind === 'recheck' && <Badge tone="warn">перепроверка</Badge>}</td>
                  <td>{r.group_name}</td>
                  <td>{r.type_name}: {r.assignment_title}</td>
                  <td>{fmtDateTime(r.submitted_at)}</td>
                  <td><Badge tone={REVIEW_TONE[r.status]}>{REVIEW_STATUS[r.status]}</Badge></td>
                  <td className="num">{r.status === 'done' ? `${fmtScore(r.score)} / ${fmtScore(r.max_score)}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
    </div>
  );
}
