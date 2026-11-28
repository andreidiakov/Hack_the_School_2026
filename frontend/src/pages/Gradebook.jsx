import { useState } from 'react';
import { authedUrl } from '../api';
import { SUB_STATUS, fmtScore, navigate, useLoad } from '../lib';
import { Empty, ErrorBox, Loading } from '../ui';

const SHORT = { submitted: 'сдана', awaiting_review: 'ждёт', in_review: 'проверка', rechecking: 'перепр.' };

export default function Gradebook({ ctx }) {
  const [group, setGroup] = useState('');
  const [view, setView] = useState('groups');
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/gradebook${group ? `?group_id=${group}` : ''}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const { assignments: cols, rows } = data;

  const grouped = view === 'groups'
    ? Object.entries(rows.reduce((acc, r) => { (acc[r.group_name || '—'] ||= []).push(r); return acc; }, {}))
    : [['', rows]];

  return (
    <div>
      <div className="section-head">
        <h2>Ведомость</h2>
        <div className="actions">
          <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Группа">
            <option value="">Все группы</option>
            {ctx.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select value={view} onChange={(e) => setView(e.target.value)} aria-label="Вид">
            <option value="groups">По группам</option>
            <option value="list">Общим списком</option>
          </select>
          <a className="btn btn-secondary" href={authedUrl(`/courses/${ctx.courseId}/gradebook.xlsx${group ? `?group_id=${group}` : ''}`)}>Скачать xlsx</a>
        </div>
      </div>
      <p className="muted small">Под оценкой — кто проверял. Нажмите на оценку, чтобы открыть работу, исправить оценку или отправить на перепроверку.</p>
      {rows.length === 0 || cols.length === 0 ? (
        <Empty title="Пока пусто">Ведомость заполнится, когда появятся опубликованные задания и студенты.</Empty>
      ) : (
        <div className="card"><div className="table-wrap">
          <table className="table gradebook">
            <thead>
              <tr>
                <th className="sticky-col">Студент</th>
                {view === 'list' && <th>Группа</th>}
                {cols.map((a) => <th key={a.id} className="num" title={a.title}><a href={`${ctx.base}/a/${a.id}`}>{a.type_name}: {a.title}</a><div className="muted small">из {fmtScore(a.max_score)}</div></th>)}
              </tr>
            </thead>
            <tbody>
              {grouped.map(([g, list]) => [
                g && <tr key={`g-${g}`} className="group-row"><td colSpan={cols.length + 1}>Группа {g}</td></tr>,
                ...list.map((r) => (
                  <tr key={r.id}>
                    <td className="sticky-col">{r.full_name}</td>
                    {view === 'list' && <td>{r.group_name}</td>}
                    {cols.map((a) => {
                      const c = r.cells[a.id];
                      if (!c) return <td key={a.id} className="num muted">—</td>;
                      return (
                        <td key={a.id} className={`num cell cell-${c.status}`} onClick={() => navigate(`${ctx.base}/s/${c.id}`)}
                          title={SUB_STATUS[c.status]}>
                          <a href={`${ctx.base}/s/${c.id}`}>{c.final_score !== null ? fmtScore(c.final_score) : SHORT[c.status]}</a>
                          {c.changes > 0 && <sup title="Оценку меняли">✎</sup>}
                          <div className="muted tiny">{c.reviewer || 'не распределена'}</div>
                        </td>
                      );
                    })}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div></div>
      )}
    </div>
  );
}
