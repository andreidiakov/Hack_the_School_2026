// Критерии задачи пишутся свободным текстом. Строка, которая начинается с числа, — критерий с баллом:
//   0.5 — Формализация        блок (часть балла за задачу)
//   +0.25 — …                 плюс
//   −0.25 — …                 штраф
//   0 — …                     обнуление
//   макс 0.5 — … / ≤ 0.5 — …  потолок
// Остальные строки — обычный текст (примечания, пояснения). Числа остаются текстом, их всегда можно поправить.
import { useEffect, useLayoutEffect, useRef } from 'react';

const NUM = String.raw`\d+(?:[.,]\d+)?`;
const CAP = new RegExp(String.raw`^(?:макс(?:имум)?\.?|≤|<=)\s*(${NUM})`, 'i');
const SIGNED = new RegExp(String.raw`^([+\-−–])\s*(${NUM})`);
const PLAIN = new RegExp(String.raw`^(${NUM})(?=\s*(?:[—–\-:]|$)|\s)`);

const toNumber = (s) => Number(s.replace(',', '.'));

/** Разбирает одну строку: { kind, token, lead, rest, value }. kind: block | plus | minus | zero | cap | text */
export function parseLine(line) {
  const lead = line.match(/^\s*/)[0];
  const body = line.slice(lead.length);
  let m = body.match(CAP);
  if (m) return { kind: 'cap', lead, token: m[0], rest: body.slice(m[0].length), value: toNumber(m[1]) };
  m = body.match(SIGNED);
  if (m) {
    const value = toNumber(m[2]);
    const kind = value === 0 ? 'zero' : m[1] === '+' ? 'plus' : 'minus';
    return { kind, lead, token: m[0], rest: body.slice(m[0].length), value: m[1] === '+' ? value : -value };
  }
  m = body.match(PLAIN);
  if (m) {
    const value = toNumber(m[1]);
    return { kind: value === 0 ? 'zero' : 'block', lead, token: m[0], rest: body.slice(m[0].length), value };
  }
  return { kind: 'text', lead, token: '', rest: body, value: null };
}

/** Строки для показа: штрафы после блока или плюса сдвигаются под него. */
export function parseCriteria(text) {
  let parent = false;
  return (text || '').split('\n').map((line) => {
    const p = parseLine(line);
    if (p.kind === 'block' || p.kind === 'plus') parent = true;
    else if (p.kind !== 'minus' && p.kind !== 'text') parent = false;
    return { ...p, indent: p.kind === 'minus' && parent };
  });
}

export const countCriteria = (text) => parseCriteria(text).filter((l) => l.kind !== 'text').length;
export const firstLine = (text) => (text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';

/** Убирает «—» или «:» между баллом и текстом при показе. */
const cleanRest = (rest) => rest.replace(/^\s*(?:[—–\-:]\s*)?/, '');

/** Критерии только для чтения: просмотр задания и экран проверки. */
export function CriteriaText({ text, compact }) {
  const lines = parseCriteria(text).filter((l) => l.token || l.rest.trim());
  if (!lines.length) return null;
  return (
    <div className={`crit-text${compact ? ' crit-text-compact' : ''}`}>
      {lines.map((l, i) => l.kind === 'text'
        ? <p key={i} className="crit-text-note">{l.rest.trim()}</p>
        : <div key={i} className={`crit-text-line${l.indent ? ' is-indent' : ''}${l.kind === 'block' ? ' is-block' : ''}`}>
          <span className={`crit-tok crit-${l.kind}`}>{l.token.replace(/\s+/g, ' ')}</span>
          <span>{cleanRest(l.rest)}</span>
        </div>)}
    </div>
  );
}

/** Подгоняет высоту textarea под текст (field-sizing: content есть не во всех браузерах). */
const fitHeight = (el) => {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
};

export function useAutoHeight(ref, value) {
  useLayoutEffect(() => { if (ref.current) fitHeight(ref.current); }, [ref, value]);
  // ширина меняется (полоса прокрутки, окно) — строки переносятся иначе, высоту надо пересчитать
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fitHeight(el); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}

export function AutoTextarea({ value, onChange, className = '', ...props }) {
  const ref = useRef(null);
  useAutoHeight(ref, value);
  return <textarea ref={ref} rows={2} value={value} onChange={onChange} className={`auto-textarea ${className}`} {...props} />;
}

const INSERTS = [
  ['block', 'Блок', '0.5 — '],
  ['plus', '+ Балл', '+0.25 — '],
  ['minus', '− Штраф', '−0.25 — '],
  ['zero', '0 Обнуление', '0 — '],
  ['cap', '≤ Потолок', 'макс 0.5 — '],
];

/** Редактор критериев: обычная textarea, под ней подсветка баллов в начале строк. */
export function CriteriaEditor({ id, value, onChange, disabled }) {
  const ref = useRef(null);
  useAutoHeight(ref, value);
  const lines = (value || '').split('\n').map(parseLine);

  const insert = (prefix) => {
    const el = ref.current;
    const text = value || '';
    const caret = el ? el.selectionEnd : text.length;
    const lineEnd = text.indexOf('\n', caret);
    const at = lineEnd === -1 ? text.length : lineEnd;
    const currentLine = text.slice(text.lastIndexOf('\n', caret - 1) + 1, at);
    const glue = currentLine.trim() ? '\n' : '';
    const next = text.slice(0, at) + glue + prefix + text.slice(at);
    onChange(next);
    const pos = at + glue.length + prefix.length;
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(pos, pos); } });
  };

  return (
    <div className="crit-input-wrap">
      <div className="crit-input-tools" role="group" aria-label="Добавить строку критерия">
        {INSERTS.map(([kind, label, prefix]) => (
          <button type="button" key={kind} className={`crit-insert crit-insert-${kind}`} disabled={disabled}
            onMouseDown={(e) => e.preventDefault()} onClick={() => insert(prefix)}>{label}</button>
        ))}
      </div>
      <div className="crit-input">
        <div className="crit-input-hl" aria-hidden="true">
          {lines.map((l, i) => (
            <span key={i}>{l.lead}{l.token && <mark className={`crit-tok crit-${l.kind}`}>{l.token}</mark>}{l.rest}{'\n'}</span>
          ))}
          {' '}
        </div>
        <textarea id={id} ref={ref} rows={3} value={value} disabled={disabled} spellCheck
          onChange={(e) => onChange(e.target.value)}
          placeholder={'0.5 — Формализация\n−0.25 — не записана область определения\nПримечание: в минус не уходим'} />
      </div>
      <p className="crit-input-hint">Строка с числом в начале — критерий, число правится прямо в тексте. Остальные строки — примечания.</p>
    </div>
  );
}

/** Номер строки критерия → её текст для комментария студенту: «не записана область определения (−0.25)». */
export const penaltyNote = (l) => `${cleanRest(l.rest).trim()} (${l.token.replace(/\s+/g, ' ').trim()})`;

/**
 * Подсказка балла по отмеченным строкам критериев.
 * Блок (0.5 — …) засчитывается целиком, штрафы под ним вычитаются только из него и не уводят в минус.
 * Плюс (+0.25 — …) добавляется, если отмечен; штрафы под ним — только из него.
 * Без блоков и плюсов задача начинается с максимума, штрафы вычитаются из него.
 * Отмеченное обнуление даёт 0, потолок ограничивает сверху. Итог — от 0 до максимума задачи.
 */
export function suggestScore(text, checked, max) {
  const lines = parseCriteria(text);
  const hasOwners = lines.some((l) => l.kind === 'block' || l.kind === 'plus');
  let total = hasOwners ? 0 : max;
  let group = null;
  let zero = false;
  let cap = Infinity;
  const close = () => { if (group) total += Math.max(0, group.value); group = null; };
  lines.forEach((l, i) => {
    const on = checked.has(i);
    if (l.kind === 'block') { close(); group = { value: l.value }; }
    else if (l.kind === 'plus') { close(); group = { value: on ? l.value : 0, off: !on }; }
    else if (l.kind === 'minus' && on) {
      if (group) { if (!group.off) group.value += l.value; } else total += l.value;
    } else if (l.kind === 'zero' && on) zero = true;
    else if (l.kind === 'cap' && on) cap = Math.min(cap, l.value);
  });
  close();
  const value = zero ? 0 : Math.min(total, cap);
  return Math.round(Math.max(0, Math.min(max, value)) * 100) / 100;
}
