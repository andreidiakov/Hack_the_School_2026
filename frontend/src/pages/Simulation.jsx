import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { plural } from '../lib';
import { Button, ErrorBox, Loading } from '../ui';

const DEFAULTS = { students: 200, groups: 8, spread: 5, assistants: 8, seniors: 1, hws: 12 };
const FIELDS = [['students', 'Студентов', 10, 1000], ['groups', 'Групп', 1, 30], ['spread', 'Разброс ± студентов в группе', 0, 30],
  ['assistants', 'Ассистентов', 1, 30], ['seniors', 'Старших', 0, 5], ['hws', 'ДЗ', 1, 30]];
const pct = (v) => `${Math.round(v * 100)}%`;
const pct1 = (v) => `${(v * 100).toFixed(1).replace('.', ',')}%`;
const works = (n) => `${n} ${plural(n, 'работа', 'работы', 'работ')}`;
const times = ['одного', 'двух', 'трёх', 'четырёх', 'пяти', 'шести'];
const range = (lo, hi) => (lo === hi ? `${lo}` : `${lo}–${hi}`);
const hwSpan = (d) => (d.from === d.to ? `ДЗ ${d.from}` : `ДЗ ${d.from}–${d.to}`);

/** Проверяющие модельного курса — так же, как их называет сервер. */
function staffNames(assistants, seniors) {
  const out = [];
  for (let i = 1; i <= seniors; i++) out.push(seniors === 1 ? 'Старший' : `Старший ${i}`);
  for (let i = 1; i <= assistants; i++) out.push(`Ассистент ${i}`);
  return out;
}
const cellKey = (member, hw) => `${member}|${hw}`;

/** Цвет ячейки: один оттенок, от светлого к тёмному. */
function shade(t) {
  const a = [238, 241, 253];
  const b = [31, 58, 168];
  const k = Math.max(0, Math.min(1, t));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
}

function Tile({ label, before, after, finalValue, note }) {
  return (
    <div className="sim-tile">
      <span className="sim-tile-label">{label}</span>
      <div className="sim-tile-values"><s>{before}</s><span aria-hidden="true">→</span>{finalValue == null ? <strong>{after}</strong> : <>
        <b>{after}</b><span aria-hidden="true">→</span><strong>{finalValue}</strong>
      </>}</div>
      <span className="sim-tile-note">{note}</span>
    </div>
  );
}

function Strips({ title, tone, hws, rows }) {
  return (
    <div className="sim-strips">
      <div className={`sim-strips-title ${tone}`}>{title}</div>
      <div className="sim-strip-scroll">
        <div className="sim-strip-grid" style={{ gridTemplateColumns: `150px repeat(${hws}, minmax(36px, 1fr)) 64px` }} role="table" aria-label={title}>
          <span role="columnheader" />
          {Array.from({ length: hws }, (_, i) => <span key={i} role="columnheader" className="sim-strip-head">ДЗ {i + 1}</span>)}
          <span role="columnheader" className="sim-strip-head is-left">разных</span>
          {rows.map((r) => [
            <span key={`${r.name}-n`} role="rowheader" className="sim-strip-name">{r.name} · гр. {r.group}</span>,
            ...r.cells.map((c, i) => (c
              ? <span key={`${r.name}-${i}`} role="cell" className={`sim-chip ${c.sub ? 'is-sub' : tone}`} title={c.sub ? `ДЗ ${i + 1}: вручную назначили ${c.who}` : undefined}>{c.who}</span>
              : <span key={`${r.name}-${i}`} role="cell" className="sim-chip is-none">—</span>)),
            <span key={`${r.name}-d`} role="cell" className={`sim-strip-count ${tone}`}>{r.distinct}</span>,
          ])}
        </div>
      </div>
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

function Results({ base, drop, scenario, setScenario, onEdit, onReroll, busy }) {
  const data = scenario === 'drop' && drop ? drop : base;
  const p = data.params;
  const [hover, setHover] = useState(null);
  const lo = Math.min(...Object.keys(data.algo.distinct_hist).map(Number));
  const hi = Math.max(...Object.keys(data.algo.distinct_hist).map(Number));
  const share = (d) => Math.max(...d.algo.max_group_share);
  const dropouts = base.auto_dropouts;
  const span = dropouts.length ? dropouts[0].to - dropouts[0].from + 1 : 0;
  const isDrop = scenario === 'drop' && drop;
  const maxStaff = Math.max(...data.staff.map((s) => s.total));
  const reviewers = `${p.assistants} ${plural(p.assistants, 'ассистент', 'ассистента', 'ассистентов')}` +
    (p.seniors ? ` и ${p.seniors === 1 ? 'старший' : `${p.seniors} старших`}` : '');

  const note1 = isDrop
    ? (drop.algo.top_max === base.algo.top_max ? 'так же, как без выбывших' : `без выбывших — ${base.algo.top_max} из ${p.hws}`)
    : `больше ${times[data.algo.top_max - 1] ? `${times[data.algo.top_max - 1]} раз` : `${data.algo.top_max} раз`} к одному не попадает никто`;
  const note2 = isDrop
    ? 'Закрепление за группой → автоматическое распределение при полном составе → после выбытия'
    : 'как доля группы на курсе — «своих» групп нет';
  const note3 = isDrop
    ? `${base.fixed.manual} из-за лимитов и ещё ${Math.max(0, drop.fixed.manual - base.fixed.manual)} из-за выбывших`
    : data.limits.length ? 'из-за лимитов по ДЗ: что не влезло к своему ассистенту, кто-то раздаёт вручную' : 'лимитов нет — каждый проверяет свою группу';
  const lede = isDrop
    ? `${drop.dropouts.map((d, i) => (i ? `${d.short} — на ${hwSpan(d)}` : `${d.short} выбыл на ${hwSpan(d)}`)).join(', ')}. Остальное как было: тот же курс, те же сдачи и лимиты.`
    : 'Тот же курс, те же сдачи и лимиты — меняется только способ распределения: закреплённый за группой ассистент → автоматическое.';

  const fixedRows = data.samples.map((s) => ({ name: s.name, group: s.group, distinct: s.fixed_distinct, cells: s.fixed }));
  const algoRows = data.samples.map((s) => ({ name: s.name, group: s.group, distinct: s.algo_distinct, cells: s.algo.map((who) => who && { who }) }));

  return <>
    <header className="sim-head">
      <div>
        <h1>Симуляция распределения</h1>
        <p>{p.students} студентов · {p.groups} {plural(p.groups, 'группа', 'группы', 'групп')} · {reviewers} · {p.hws} ДЗ · {data.limits.length} {plural(data.limits.length, 'лимит', 'лимита', 'лимитов')} по ДЗ</p>
      </div>
      <div className="sim-head-actions">
        <Button kind="secondary" onClick={onEdit}>Изменить модель</Button>
        <Button kind="secondary" disabled={busy} onClick={onReroll}>{busy ? 'Считаем…' : 'Другой случай'}</Button>
      </div>
    </header>

    <section className="sim-hero">
      <div>
        <h2>Студента проверяют {range(lo, hi)} {plural(hi, 'разный ассистент', 'разных ассистента', 'разных ассистентов')}, а не один</h2>
        <p>{lede}</p>
      </div>
      {dropouts.length > 0 && <div className="sim-switch" role="group" aria-label="Сценарий">
        <button type="button" aria-pressed={!isDrop} onClick={() => setScenario('base')}>Все на месте</button>
        <button type="button" aria-pressed={!!isDrop} disabled={!drop} onClick={() => setScenario('drop')}>
          {dropouts.length === 2 ? 'Двое' : dropouts.length} выбыли на {span} ДЗ
        </button>
      </div>}
    </section>

    <div className="sim-tiles">
      <Tile label="Работ студента у одного проверяющего" before={`${data.fixed.top_max} из ${p.hws}`} after={`${data.algo.top_max} из ${p.hws}`} note={note1} />
      <Tile label="Доля одной группы у проверяющего" before={pct(Math.max(...base.fixed.max_group_share))} after={isDrop ? pct1(share(base)) : pct(share(base))} finalValue={isDrop ? pct1(share(drop)) : null} note={note2} />
      <Tile label="Перекинуть руками" before={data.fixed.manual} after={0} note={note3} />
    </div>

    <section className="sim-card">
      <h2>Кто проверял работы трёх студентов</h2>
      <Strips title="Ассистент закреплён за группой" tone="is-fixed" hws={p.hws} rows={fixedRows} />
      <div className="sim-divider" />
      <Strips title="Автоматическое распределение" tone="is-algo" hws={p.hws} rows={algoRows} />
      <p className="sim-legend"><span className="sim-chip is-sub">А4</span>замена вручную: ассистент пропускает ДЗ, упёрся в лимит или выбыл — работы его группы кто-то перекидывает руками</p>
    </section>

    <details className="sim-more">
      <summary>Подробнее: все студенты, группы у каждого проверяющего, нагрузка</summary>
      <div className="sim-more-body">
        <p className="sim-summary">
          {data.groups.length} {plural(data.groups.length, 'группа', 'группы', 'групп')} по {data.groups.map((g) => g.size).join(', ')} чел. —
          {' '}<b>{data.totals.assigned} из {data.totals.submitted}</b> работ распределено,
          {' '}нераспределённых: <b>{data.totals.unassigned}</b>, нарушений лимитов: <b>{data.totals.limit_violations}</b>.
        </p>
        <section className="sim-block">
          <h2>Сколько разных проверяющих у студента</h2>
          <div className="sim-pair">
            <Histogram title="Ассистент закреплён за группой" hist={data.fixed.distinct_hist} max={p.assistants + p.seniors} students={data.fixed.students} tone="is-base" onHover={setHover} />
            <Histogram title="Автоматическое распределение" hist={data.algo.distinct_hist} max={p.assistants + p.seniors} students={data.algo.students} tone="is-algo" onHover={setHover} />
          </div>
        </section>
        <section className="sim-block">
          <h2>Из каких групп работы у проверяющего</h2>
          <p>Цвет темнее — доля больше. Справедливо, когда доли близки к доле группы на курсе (нижняя строка).</p>
          <div className="sim-pair sim-pair-heat">
            <Heatmap title="Ассистент закреплён за группой" matrix={data.fixed.matrix} staff={data.staff} groups={data.groups} onHover={setHover} />
            <Heatmap title="Автоматическое распределение" matrix={data.algo.matrix} staff={data.staff} groups={data.groups} onHover={setHover} />
          </div>
        </section>
        <section className="sim-block">
          <h2>Нагрузка за семестр</h2>
          <div className="sim-load">
            {data.staff.map((s) => (
              <div key={s.name} className="sim-load-row" onMouseEnter={() => setHover(`${s.name}: ${works(s.total)} за семестр, по ДЗ — ${s.per_hw.join(' · ')}`)} onMouseLeave={() => setHover(null)}>
                <span>{s.name}</span>
                <span className="sim-load-track"><span style={{ width: `${(100 * s.total) / maxStaff}%` }} /></span>
                <b>{s.total}</b>
              </div>
            ))}
          </div>
        </section>
        <p className="sim-hover" aria-live="polite">{hover || 'Наведите на столбик, ячейку или строку, чтобы увидеть числа.'}</p>
      </div>
    </details>
  </>;
}

function Params({ form, setForm, grid, setGrid, onApply, onCancel, busy }) {
  const names = staffNames(form.assistants, form.seniors);
  const hws = Array.from({ length: form.hws }, (_, i) => i + 1);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value === '' ? '' : Number(e.target.value) });
  const setCell = (m, h, v) => {
    const next = { ...grid };
    const clean = v.replace(/\D/g, '').slice(0, 4);
    if (clean === '') delete next[cellKey(m, h)]; else next[cellKey(m, h)] = clean;
    setGrid(next);
  };
  const fillRow = (m) => {
    const first = hws.map((h) => grid[cellKey(m, h)]).find((v) => v !== undefined);
    if (first === undefined) { document.getElementById(`lim-${m}-1`)?.focus(); return; }
    const next = { ...grid };
    hws.forEach((h) => { next[cellKey(m, h)] = first; });
    setGrid(next);
  };
  const free = hws.map((h) => names.filter((m) => grid[cellKey(m, h)] === undefined).length);
  const tone = (v) => (v === undefined ? '' : Number(v) === 0 ? ' is-zero' : ' is-set');

  return <>
    <header className="sim-params-head">
      <button type="button" className="sim-back" onClick={onCancel}>← Симуляция</button>
      <h1>Параметры модели</h1>
    </header>
    <form className="sim-card" onSubmit={(e) => { e.preventDefault(); onApply(); }}>
      <div className="sim-fields">
        {FIELDS.map(([k, label, min, max]) => (
          <label key={k}><span>{label}</span><input type="number" min={min} max={max} required value={form[k]} onChange={set(k)} /></label>
        ))}
        <span className="sim-grow" />
        <Button type="submit" disabled={busy}>{busy ? 'Считаем…' : 'Применить'}</Button>
        <Button kind="secondary" onClick={onCancel}>Отмена</Button>
      </div>
      <div className="sim-divider" />
      <div className="sim-limits-head">
        <span>Лимиты по ДЗ</span>
        <span className="sim-grow" />
        <button type="button" className="sim-text-btn" onClick={() => setGrid({})}>Очистить</button>
      </div>
      <p className="sim-hint">Сколько работ проверяющий может взять на этом ДЗ. Пусто — без лимита, <span className="sim-zero">0</span> — не проверяет это ДЗ. Клик по имени — один лимит на все ДЗ.</p>
      <div className="sim-strip-scroll">
        <div className="sim-limit-grid" role="grid" aria-label="Лимиты по ДЗ" style={{ gridTemplateColumns: `120px repeat(${form.hws || 1}, minmax(52px, 1fr))` }}>
          <span />
          {hws.map((h) => <span key={h} className="sim-strip-head">ДЗ {h}</span>)}
          {names.map((m) => [
            <button key={`${m}-n`} type="button" className="sim-limit-name" onClick={() => fillRow(m)}>{m}</button>,
            ...hws.map((h) => {
              const v = grid[cellKey(m, h)];
              return <input key={`${m}-${h}`} id={`lim-${m}-${h}`} aria-label={`${m}, ДЗ ${h}: лимит`} inputMode="numeric" placeholder="—"
                className={`sim-limit-cell${tone(v)}`} value={v ?? ''} onChange={(e) => setCell(m, h, e.target.value)} />;
            }),
          ])}
          <span className="sim-strip-name">Без лимита</span>
          {free.map((n, i) => <span key={i} className={`sim-strip-head${n < names.length - 1 ? ' is-warn' : ''}`}>{n}</span>)}
        </div>
      </div>
    </form>
  </>;
}

export default function Simulation() {
  const [form, setForm] = useState(DEFAULTS);
  const [grid, setGrid] = useState(null);
  const [applied, setApplied] = useState(null); // параметры последнего расчёта
  const [result, setResult] = useState(null);   // { base, drop }
  const [scenario, setScenario] = useState('base');
  const [view, setView] = useState('results');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (params) => {
    setBusy(true);
    setError(null);
    try {
      const post = (extra) => api('/simulation/distribution', { method: 'POST', body: { ...params, ...extra } });
      const [base, drop] = await Promise.all([post({}), post({ dropouts: 'auto' })]);
      setResult({ base, drop: base.auto_dropouts.length ? drop : null });
      setApplied(params);
      if (!Array.isArray(params.limits)) {
        const g = {};
        base.limits.forEach((l) => { g[cellKey(l.member, l.hw)] = String(l.limit); });
        setGrid(g);
      }
      return true;
    } catch (e) { setError(e); return false; }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { run({ ...DEFAULTS, limits: 'realistic', seed: 42 }); }, [run]);

  const limitsList = useMemo(() => Object.entries(grid || {}).map(([k, v]) => {
    const [member, hw] = k.split('|');
    return { member, hw: Number(hw), limit: Number(v) };
  }), [grid]);

  const apply = async () => {
    const ok = await run({ ...form, limits: limitsList, seed: applied?.seed ?? 42 });
    if (ok) setView('results');
  };
  const cancel = () => {
    if (applied) {
      setForm(Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, applied[k]])));
      if (Array.isArray(applied.limits)) {
        const g = {};
        applied.limits.forEach((l) => { g[cellKey(l.member, l.hw)] = String(l.limit); });
        setGrid(g);
      } else if (result) {
        const g = {};
        result.base.limits.forEach((l) => { g[cellKey(l.member, l.hw)] = String(l.limit); });
        setGrid(g);
      }
    }
    setView('results');
  };
  const reroll = () => run({ ...applied, seed: Math.floor(Math.random() * 1e6) });

  return (
    <div className="sim">
      <ErrorBox error={error} />
      {view === 'params' && grid
        ? <Params form={form} setForm={setForm} grid={grid} setGrid={setGrid} onApply={apply} onCancel={cancel} busy={busy} />
        : result
          ? <Results base={result.base} drop={result.drop} scenario={scenario} setScenario={setScenario} busy={busy}
              onEdit={() => setView('params')} onReroll={reroll} />
          : !error && <Loading text="Распределяем работы…" />}
    </div>
  );
}
