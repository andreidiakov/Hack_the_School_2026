import { Fragment, useState } from 'react';
import { authedUrl } from '../api';
import { SUB_STATUS, fmtScore, useLoad } from '../lib';
import { Empty, ErrorBox, Loading } from '../ui';

const typeLabels = { hw: 'Домашние задания', test: 'Контрольные работы' };
const nameOrder = new Intl.Collator('ru', { sensitivity: 'base' });
const groupOrder = new Intl.Collator('ru', { numeric: true });

function columnLetter(index) {
  let label = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

function Score({ cell, base }) {
  if (!cell) return null;
  const info = [SUB_STATUS[cell.status], cell.reviewer, cell.changes > 0 && 'Оценку меняли'].filter(Boolean).join(' · ');
  return <a className="sheet-score" href={`${base}/s/${cell.id}`} title={info}>
    {cell.final_score != null ? fmtScore(cell.final_score) : SUB_STATUS[cell.status]}
    {cell.changes > 0 && <sup aria-label="Оценку меняли">✎</sup>}
  </a>;
}

function average(values) {
  const scores = values.filter((value) => typeof value === 'number');
  if (!scores.length) return '';
  return fmtScore(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

function detailColumns(assignment) {
  const criteria = (assignment.criteria ?? []).map((k) => ({
    label: k.title + (k.is_active ? '' : ' (архив)'), max: k.max_points, value: (cell) => cell?.points?.[k.id],
  }));
  return [
    ...criteria,
    { label: 'Балл проверки', max: assignment.max_score, value: (cell) => cell?.primary_score },
    { label: 'Проверяющий', value: (cell) => cell?.reviewer },
    { label: 'Статус', value: (cell) => cell ? SUB_STATUS[cell.status] : 'Нет сдачи' },
  ];
}

export default function Gradebook({ ctx, assignmentId }) {
  const [group, setGroup] = useState('');
  const [sort, setSort] = useState('group');
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/gradebook`);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  const { assignments, rows } = data;
  const sheet = assignments.find((a) => a.id === assignmentId);
  const base = `${ctx.base}/gradebook`;
  if (assignmentId && !sheet) return <Empty title="Работы нет в ведомости"><a href={base}>К ведомости курса</a></Empty>;

  const filtered = rows
    .filter((r) => !group || String(r.group_id) === group)
    .sort((a, b) => nameOrder.compare(a.full_name, b.full_name) || a.id - b.id);
  const byGroup = sort === 'group';
  const blocks = new Map();
  for (const row of filtered) {
    const key = byGroup ? row.group_name || null : null;
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(row);
  }
  const groupNames = [...blocks.keys()].sort((a, b) => {
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return groupOrder.compare(a, b);
  });
  const details = sheet ? detailColumns(sheet) : [];
  const count = 2 + (sheet ? details.length + 1 : assignments.length + (assignments.length ? 2 : 0));
  const exportPath = `/courses/${ctx.courseId}/gradebook.xlsx${group ? `?group_id=${group}` : ''}`;
  const maxPoints = assignments.reduce((total, a) => total + a.max_score, 0);
  let rowNumber = 2;

  return (
    <section className="sheet-book">
      <div className="section-head">
        <h2>Ведомость</h2>
        <div className="actions">
          <select aria-label="Группа" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">Все группы</option>
            {ctx.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select aria-label="Сортировка ведомости" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="group">По группам</option>
            <option value="name">По алфавиту</option>
          </select>
          <a className="btn btn-secondary" href={authedUrl(exportPath)}>Скачать XLSX</a>
        </div>
      </div>
      {sheet && sheet.criteria == null && (
        <p className="sheet-note" role="status">Сервер вернул только общие данные работы. Оценки по критериям доступны в карточке сдачи.</p>
      )}
      <div className="sheet-frame">
        <div key={sheet?.id || 'all'} className="sheet-scroll" role="region" aria-label={sheet?.title || 'Ведомость всего курса'} tabIndex={0}>
          <table className="sheet-grid">
            <thead>
              <tr className="sheet-letters" aria-hidden="true"><th className="sheet-number" />
                {Array.from({ length: count }, (_, i) => <th className={i === 0 ? 'sheet-name' : ''} key={i}>{columnLetter(i)}</th>)}
              </tr>
              <tr className="sheet-bands">
                <th className="sheet-number">1</th><th className="sheet-name" rowSpan={2} scope="col">ФИО</th><th rowSpan={2} scope="col">Группа</th>
                {sheet ? <>
                  <th colSpan={details.length - 1} className={`band-${sheet.type}`}>Первичная проверка · {sheet.title}</th>
                  <th colSpan={2} className="band-final">Результат</th>
                </> : Object.entries(typeLabels).map(([type, label]) => {
                  const length = assignments.filter((a) => a.type === type).length;
                  return length > 0 && <th key={type} scope="colgroup" colSpan={length} className={`band-${type}`}>{label}</th>;
                })}
                {!sheet && assignments.length > 0 && <th colSpan={2} className="band-final">По курсу</th>}
              </tr>
              <tr className="sheet-labels"><th className="sheet-number">2</th>
                {sheet ? <>
                  {details.map((col, i) => <th key={i} scope="col">{col.label}{col.max != null && <small>из {fmtScore(col.max)}</small>}</th>)}
                  <th scope="col">Итог<small>из {fmtScore(sheet.max_score)}</small></th>
                </> : assignments.map((a) => <th scope="col" key={a.id}><a href={`${base}/${a.id}`} title="Открыть детализацию">{a.title}</a><small>из {fmtScore(a.max_score)}</small></th>)}
                {!sheet && assignments.length > 0 && <th title="Среднее по выставленным оценкам за ДЗ и КР">Средний балл</th>}
                {!sheet && assignments.length > 0 && <th title="Сумма выставленных итоговых баллов по ДЗ и КР">Набрано<small>из {fmtScore(maxPoints)}</small></th>}
              </tr>
            </thead>
            <tbody>
              {groupNames.map((groupName) => <Fragment key={groupName === null ? 'ungrouped' : `group-${groupName}`}>
                {byGroup && <tr className="sheet-group"><th className="sheet-number">{++rowNumber}</th><td colSpan={count}>{groupName === null ? 'Без группы' : `Группа ${groupName}`}</td></tr>}
                {blocks.get(groupName).map((r) => (
                  <tr key={r.id}>
                    <td className="sheet-number">{++rowNumber}</td><th scope="row" className="sheet-name">{r.full_name}</th><td>{r.group_name}</td>
                    {sheet ? <>
                      {details.map((col, i) => {
                        const value = col.value(r.cells[sheet.id]);
                        return <td key={i}>{typeof value === 'number' ? fmtScore(value) : value}</td>;
                      })}
                      <td className="sheet-final"><Score cell={r.cells[sheet.id]} base={ctx.base} /></td>
                    </> : assignments.map((a) => <td key={a.id}><Score cell={r.cells[a.id]} base={ctx.base} /></td>)}
                    {!sheet && assignments.length > 0 && <td className="sheet-final">{average(Object.values(r.cells).map((c) => c?.final_score))}</td>}
                    {!sheet && assignments.length > 0 && <td className="sheet-final">{r.awarded_points != null && fmtScore(r.awarded_points)}</td>}
                  </tr>
                ))}
              </Fragment>)}
              {assignments.length > 0 && filtered.length > 0 && <tr className="sheet-averages">
                <td className="sheet-number">{++rowNumber}</td><th scope="row" className="sheet-name">Средний балл</th><td />
                {sheet ? <>
                  {details.map((col, i) => <td key={i}>{col.max != null && average(filtered.map((r) => col.value(r.cells[sheet.id])))}</td>)}
                  <td>{average(filtered.map((r) => r.cells[sheet.id]?.final_score))}</td>
                </> : <>
                  {assignments.map((a) => <td key={a.id}>{average(filtered.map((r) => r.cells[a.id]?.final_score))}</td>)}
                  <td colSpan={2} />
                </>}
              </tr>}
            </tbody>
          </table>
        </div>
        {!filtered.length && <Empty title="В этом списке пока нет студентов" />}
        {!assignments.length && filtered.length > 0 && <p className="sheet-note">Оценки появятся после публикации ДЗ или КР.</p>}
        <nav className="sheet-tabs" aria-label="Листы ведомости">
          <a href={base} aria-current={!sheet ? 'page' : undefined}>Весь курс</a>
          {assignments.map((a) => <a key={a.id} href={`${base}/${a.id}`} aria-current={a.id === assignmentId ? 'page' : undefined}>{a.title}</a>)}
        </nav>
      </div>
      {sheet && <a className="sheet-assignment" href={`${ctx.base}/a/${sheet.id}`}>Открыть задание</a>}
    </section>
  );
}
