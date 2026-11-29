import { useState } from 'react';
import { api } from '../api';
import { initials } from '../dashboardIcons';
import { fmtDate, fmtDateTime, fmtScore, isPast, navigate, plural, relDeadline, useLoad } from '../lib';
import { Empty, ErrorBox, Loading, useApp } from '../ui';

const TABS = [
  ['todo', 'К проверке'],
  ['recheck', 'Перепроверки'],
  ['done', 'Проверенные'],
];

const shortDate = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' });
const works = (n) => `${n} ${plural(n, 'работа', 'работы', 'работ')}`;

function Progress({ done, total, ok }) {
  return (
    <span className="qr-progress" aria-hidden="true">
      <span className={ok ? 'is-ok' : ''} style={{ width: `${total ? (100 * done) / total : 0}%` }} />
    </span>
  );
}

function QueueRow({ r, href }) {
  const working = r.status === 'in_progress';
  const byCriteria = r.grading_format === 'by_criteria' && r.criteria_total > 0;
  return (
    <a className={`qr-row${working ? ' is-working' : ''}`} href={href}>
      <span className="qr-avatar" aria-hidden="true">{initials(r.student)}</span>
      <span className="qr-who">
        <strong>{r.student}{r.group_name && <span> · {r.group_name}</span>}</strong>
        <small>
          {r.type_name} {r.assignment_title.replace(/^(ДЗ|МКР|КР)\s*/, '')} · сдана {fmtDateTime(r.submitted_at)}
          {!!r.late && <em className="qr-tag qr-tag-warn">после дедлайна</em>}
          {r.kind === 'recheck' && <em className="qr-tag qr-tag-warn">перепроверка вслепую</em>}
        </small>
      </span>
      <span className="qr-state">
        {r.status === 'done'
          ? <><b>{fmtScore(r.score)}</b> из {fmtScore(r.max_score)}</>
          : working
            ? (byCriteria
              ? <>Оценено {r.scored} из {r.criteria_total} {plural(r.criteria_total, 'пункта', 'пунктов', 'пунктов')}<Progress done={r.scored} total={r.criteria_total} /></>
              : 'Черновик сохранён')
            : <span className={isPast(r.review_deadline) ? 'text-error' : ''}>проверить до {fmtDate(r.review_deadline)}</span>}
      </span>
      <span className={`btn ${working ? 'btn-primary' : 'btn-secondary'} qr-action`}>{r.status === 'done' ? 'Открыть' : working ? 'Продолжить' : 'Начать'}</span>
    </a>
  );
}

export default function Queue({ ctx }) {
  const { toast } = useApp();
  const [tab, setTab] = useState('todo');
  const [assignment, setAssignment] = useState('');
  const [search, setSearch] = useState('');
  const qs = new URLSearchParams(Object.entries({ status: tab, assignment_id: assignment, q: search.trim() }).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/my-reviews?${qs}`);

  const next = async () => {
    try {
      const { review_id: rid } = await api(`/courses/${ctx.courseId}/my-reviews/next`);
      if (rid) navigate(`${ctx.base}/r/${rid}`);
      else toast('Непроверенных работ нет');
    } catch (e) { toast(e.message, 'error'); }
  };

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  const href = (r) => `${ctx.base}/r/${r.id}`;
  const working = data.items.filter((r) => r.status === 'in_progress');
  const assigned = data.items.filter((r) => r.status === 'assigned');
  const { stats } = data;

  return (
    <div className="queue">
      <header className="queue-head">
        <div>
          <h2>Очередь проверки</h2>
          <p>{data.left ? `Ждут проверки: ${works(data.left)}` : 'Всё проверено'}</p>
        </div>
        {data.left > 0 && <button type="button" className="btn btn-primary queue-next" onClick={next}>
          Проверить следующую
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>}
      </header>

      {data.progress.length > 0 && (
        <div className="queue-cards" role="group" aria-label="Фильтр по заданию">
          {data.progress.map((p) => {
            const done = p.done === p.total;
            const active = String(p.assignment_id) === assignment;
            return (
              <button type="button" key={p.assignment_id} className={`queue-card${active ? ' is-active' : ''}`} aria-pressed={active}
                onClick={() => setAssignment(active ? '' : String(p.assignment_id))}>
                <strong>{p.title}</strong>
                <span className="queue-card-bar"><Progress done={p.done} total={p.total} ok={done} /><b className={done ? 'text-ok' : ''}>{p.done} из {p.total}</b></span>
                <small className={done ? 'text-ok' : isPast(p.review_deadline) ? 'text-error' : 'text-warn'}>
                  {done ? 'всё проверено' : `до ${shortDate.format(new Date(p.review_deadline)).replace('.', '')} · ${relDeadline(p.review_deadline)}`}
                  {p.limit !== null && <span className="muted"> · лимит {p.limit}</span>}
                </small>
              </button>
            );
          })}
        </div>
      )}

      <div className="queue-tools">
        <div className="queue-tabs" role="tablist" aria-label="Какие работы показать">
          {TABS.filter(([key]) => key === 'todo' || key === tab || data.counts[key] > 0).map(([key, label]) => (
            <button type="button" role="tab" key={key} aria-selected={tab === key} onClick={() => setTab(key)}>
              {label} · {data.counts[key]}
            </button>
          ))}
        </div>
        <label className="queue-search">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          <input type="search" placeholder="Фамилия студента" aria-label="Поиск по фамилии" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>

      {data.items.length === 0 ? (
        <Empty title={search || assignment ? 'Никого не нашли' : tab === 'todo' ? 'Работ к проверке нет' : 'Здесь пусто'}>
          {tab === 'todo' && !search && !assignment ? 'Новые работы появятся здесь сразу, как только студенты их сдадут.' : null}
        </Empty>
      ) : tab === 'todo' ? (
        <>
          {working.length > 0 && <section className="queue-group">
            <h3>В работе</h3>
            <div className="queue-list">{working.map((r) => <QueueRow key={r.id} r={r} href={href(r)} />)}</div>
          </section>}
          {assigned.length > 0 && <section className="queue-group">
            <h3>Назначены вам · {assigned.length}</h3>
            <div className="queue-list">{assigned.map((r) => <QueueRow key={r.id} r={r} href={href(r)} />)}</div>
          </section>}
        </>
      ) : (
        <div className="queue-list">{data.items.map((r) => <QueueRow key={r.id} r={r} href={href(r)} />)}</div>
      )}

      {tab === 'todo' && stats.done > 0 && (
        <div className="queue-done">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>Проверено {works(stats.done)}{stats.today ? ` · сегодня ${stats.today}` : ''}{stats.avg_minutes ? ` · в среднем ${stats.avg_minutes} мин на работу` : ''}</span>
          <button type="button" className="link-btn" onClick={() => setTab('done')}>Показать проверенные</button>
        </div>
      )}
    </div>
  );
}
