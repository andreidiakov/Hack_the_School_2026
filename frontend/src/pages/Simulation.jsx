import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { plural } from '../lib';
import { Button, ErrorBox, Loading } from '../ui';

const DEFAULTS = { students: 200, assistants: 8, seniors: 1, groups: 8, spread: 5, hws: 12, limits: 'realistic', seed: 42 };
const pct = (v) => `${Math.round(v * 100)}%`;
const works = (n) => `${n} ${plural(n, 'работа', 'работы', 'работ')}`;

/** Цвет ячейки: один оттенок, от светлого к тёмному. */
function shade(t) {
  const a = [238, 241, 253];
  const b = [31, 58, 168];
  const k = Math.max(0, Math.min(1, t));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
}

function Stat({ label, before, after, hint }) {
  return (
    <div className="sim-stat">
      <span>{label}</span>
      <strong>{after}</strong>
      <small>при закреплении за группой: <b>{before}</b></small>
      {hint && <em>{hint}</em>}
    </div>
  );
}

function Histogram({ title, hist, max, students, tone, onHover }) {
  const peak = Math.max(1, ...Object.values(hist));
  return (
    <figure className="sim-hist">
      <figcaption>{title}</figcaption>
      <div className="sim-hist-plot" role="img" aria-label={`${title}: ${Object.entries(hist).map(([k, v]) => `${k} — ${v}`).join(', ')}`}>
        {Array.from({ length: max }, (_, i) => i + 1).map((k) => {
          const v = hist[k] || 0;
          return (
            <div key={k} className="sim-hist-col" onMouseEnter={() => onHover(`${title}: ${k} ${plural(k, 'проверяющий', 'проверяющих', 'проверяющих')} — у ${v} из ${students} студентов`)} onMouseLeave={() => onHover(null)}>
              <span className="sim-hist-val">{v || ''}</span>
              <span className={`sim-hist-bar ${tone}`} style={{ height: `${(100 * v) / peak}%` }} />
              <span className="sim-hist-key">{k}</span>
            </div>
          );
        })}
      </div>
    </figure>
  );
}

function Heatmap({ title, matrix, staff, groups, onHover }) {
  return (
    <figure className="sim-heat">
      <figcaption>{title}</figcaption>
      <div className="sim-heat-grid" style={{ gridTemplateColumns: `minmax(96px, auto) repeat(${groups.length}, minmax(34px, 1fr))` }} role="table" aria-label={title}>
        <span role="columnheader" />
        {groups.map((g, i) => <span key={g.name} role="columnheader" className="sim-heat-col">Г{i + 1}</span>)}
        {staff.map((s, r) => {
          const total = matrix[r].reduce((a, b) => a + b, 0);
          return [
            <span key={`h${r}`} role="rowheader" className="sim-heat-row">{s.name}</span>,
            ...matrix[r].map((v, gi) => {
              const share = total ? v / total : 0;
              return (
                <span key={`${r}-${gi}`} role="cell" className="sim-heat-cell" style={{ background: total ? shade(share) : '#f5f6f8', color: share > 0.45 ? '#fff' : '#1b2230' }}
                  onMouseEnter={() => onHover(total ? `${s.name} · ${groups[gi].name} (${groups[gi].size} чел.): ${works(v)} — ${pct(share)} всех его работ` : `${s.name} не проверяет`)}
                  onMouseLeave={() => onHover(null)}>
                  {total ? pct(share) : '—'}
                </span>
              );
            }),
          ];
        })}
        <span className="sim-heat-row sim-heat-ref">Доля группы на курсе</span>
        {groups.map((g) => <span key={`r${g.name}`} className="sim-heat-ref">{pct(g.share)}</span>)}
      </div>
    </figure>
  );
}

export default function Simulation() {
  const [form, setForm] = useState(DEFAULTS);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [hover, setHover] = useState(null);

  const run = useCallback(async (params) => {
    setBusy(true);
    setError(null);
    try { setData(await api('/simulation/distribution', { method: 'POST', body: params })); }
    catch (e) { setError(e); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { run(DEFAULTS); }, [run]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const p = data?.params;
  const maxStaff = data ? Math.max(...data.staff.map((s) => s.total)) : 1;

  return (
    <div className="sim">
      <header className="dash-heading"><h1>Симуляция распределения</h1></header>
      <p className="sim-lead">
        Проверяем, решает ли автоматическое распределение проблему «ассистент закреплён за группой».
        Ниже — модельный курс, по которому работает <b>тот же алгоритм</b>, что и в системе: работы распределяются сразу при сдаче,
        с лимитами на задания. Рабочие данные не затрагиваются.
      </p>

      <form className="sim-controls" onSubmit={(e) => { e.preventDefault(); run(form); }}>
        {[['students', 'Студентов', 10, 1000], ['groups', 'Групп', 1, 30], ['spread', 'Разброс групп ±', 0, 30],
          ['assistants', 'Ассистентов', 1, 30], ['seniors', 'Старших', 0, 5], ['hws', 'ДЗ', 1, 30]].map(([k, label, min, max]) => (
          <label key={k}><span>{label}</span><input type="number" min={min} max={max} value={form[k]} onChange={set(k)} /></label>
        ))}
        <label><span>Лимиты</span>
          <select value={form.limits} onChange={set('limits')}>
            <option value="realistic">Как в жизни</option>
            <option value="none">Без лимитов</option>
          </select>
        </label>
        <div className="sim-actions">
          <Button type="submit" disabled={busy}>{busy ? 'Считаем…' : 'Пересчитать'}</Button>
          <Button kind="secondary" disabled={busy} onClick={() => { const next = { ...form, seed: Math.floor(Math.random() * 1e6) }; setForm(next); run(next); }}>Другой случай</Button>
        </div>
      </form>

      <ErrorBox error={error} />
      {!data && !error && <Loading text="Распределяем работы…" />}
      {data && <>
        <p className="sim-summary">
          {p.students} студентов в {p.groups} группах ({data.groups.map((g) => g.size).join(', ')} чел.),
          {' '}{p.assistants} {plural(p.assistants, 'ассистент', 'ассистента', 'ассистентов')}
          {p.seniors > 0 && ` и ${p.seniors} ${plural(p.seniors, 'старший', 'старших', 'старших')}`}, {p.hws} ДЗ —
          {' '}<b>{data.totals.assigned} из {data.totals.submitted}</b> работ распределено,
          {' '}нераспределённых: <b>{data.totals.unassigned}</b>, нарушений лимитов: <b>{data.totals.limit_violations}</b>.
        </p>

        <div className="sim-stats">
          <Stat label="Разных проверяющих у студента за семестр" after={`${data.algo.distinct_avg} в среднем`} before={data.fixed.distinct_avg}
            hint={`минимум ${data.algo.distinct_min} — у каждого студента`} />
          <Stat label="Больше всего работ студента у одного проверяющего" after={`${data.algo.top_max} из ${p.hws}`} before={`${data.fixed.top_max} из ${p.hws}`}
            hint="один ассистент не определяет оценки студента" />
          <Stat label="Доля «самой частой» группы у проверяющего" after={`до ${pct(Math.max(...data.algo.max_group_share))}`} before={pct(Math.max(...data.fixed.max_group_share))}
            hint={`при равномерном смешивании ≈ ${pct(Math.max(...data.groups.map((g) => g.share)))}`} />
          <Stat label="Разных студентов у проверяющего" after={`до ${Math.max(...data.staff.map((s) => s.students_seen))}`} before={`${Math.max(...data.staff.map((s) => s.fixed_students_seen))}`}
            hint="ассистент видит весь поток, а не одну группу" />
        </div>

        <section className="sim-block">
          <h2>1. Работы студента разнесены по разным проверяющим</h2>
          <p>Сколько разных проверяющих проверили 12 работ одного студента. При закреплении за группой у всех ровно один.</p>
          <div className="sim-pair">
            <Histogram title="Ассистент закреплён за группой" hist={data.fixed.distinct_hist} max={p.assistants + p.seniors} students={data.fixed.students} tone="is-base" onHover={setHover} />
            <Histogram title="Автоматическое распределение" hist={data.algo.distinct_hist} max={p.assistants + p.seniors} students={data.algo.students} tone="is-algo" onHover={setHover} />
          </div>
          <p className="sim-note">По горизонтали — число разных проверяющих у студента, по вертикали — сколько студентов. К одному и тому же проверяющему студент попадает не больше {works(data.algo.top_max)} из {p.hws}.</p>
        </section>

        <section className="sim-block">
          <h2>2. У проверяющего нет «своей» группы</h2>
          <p>Какая доля работ каждого проверяющего приходит из каждой группы. Цвет темнее — доля больше. Справедливо, когда доли близки к доле группы на курсе (нижняя строка).</p>
          <div className="sim-pair sim-pair-heat">
            <Heatmap title="Ассистент закреплён за группой" matrix={data.fixed.matrix} staff={data.staff} groups={data.groups} onHover={setHover} />
            <Heatmap title="Автоматическое распределение" matrix={data.algo.matrix} staff={data.staff} groups={data.groups} onHover={setHover} />
          </div>
        </section>

        <p className="sim-hover" aria-live="polite">{hover || 'Наведите на столбик или ячейку, чтобы увидеть числа.'}</p>

        <section className="sim-block">
          <h2>3. Нагрузка и лимиты</h2>
          <p>Сколько работ за семестр получил каждый проверяющий. Лимиты на задания соблюдены: нарушений — {data.totals.limit_violations}.</p>
          <div className="sim-load">
            {data.staff.map((s) => (
              <div key={s.name} className="sim-load-row" onMouseEnter={() => setHover(`${s.name}: ${works(s.total)} за семестр, по ДЗ — ${s.per_hw.join(' · ')}`)} onMouseLeave={() => setHover(null)}>
                <span>{s.name}</span>
                <span className="sim-load-track"><span style={{ width: `${(100 * s.total) / maxStaff}%` }} /></span>
                <b>{s.total}</b>
              </div>
            ))}
          </div>
          {data.limits.length > 0 && <details className="sim-limits">
            <summary>Какие лимиты стояли · {data.limits.length}</summary>
            <table className="table">
              <thead><tr><th>ДЗ</th><th>Кто</th><th className="num">Лимит</th><th>Зачем</th></tr></thead>
              <tbody>{[...data.limits].sort((a, b) => a.hw - b.hw).map((l, i) => <tr key={i}><td>ДЗ {l.hw}</td><td>{l.member}</td><td className="num">{l.limit}</td><td className="muted">{l.why}</td></tr>)}</tbody>
            </table>
          </details>}
        </section>
      </>}
    </div>
  );
}
