import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

export const ROLE = {
  teacher: 'Преподаватель',
  senior_assistant: 'Старший ассистент',
  assistant: 'Ассистент',
  student: 'Студент',
};

export const SUB_STATUS = {
  submitted: 'Сдана',
  awaiting_review: 'Ждёт проверки',
  in_review: 'На проверке',
  reviewed: 'Проверена',
  rechecking: 'На перепроверке',
};

export const SUB_TONE = {
  submitted: 'neutral',
  awaiting_review: 'info',
  in_review: 'info',
  reviewed: 'ok',
  rechecking: 'warn',
};

export const REVIEW_STATUS = { assigned: 'Назначена', in_progress: 'В работе', done: 'Готово' };
export const REVIEW_TONE = { assigned: 'neutral', in_progress: 'info', done: 'ok' };
export const A_STATUS = { draft: 'Черновик', published: 'Опубликовано', closed: 'Закрыто' };
export const A_TONE = { draft: 'neutral', published: 'ok', closed: 'muted' };
export const TYPE_NAME = { hw: 'ДЗ', mini_test: 'МКР', test: 'КР' };
export function splitAssignmentTitle(title, type) {
  const prefix = title.match(new RegExp(`^${TYPE_NAME[type]}\\s*\\.?\\s*(?:№\\s*)?(\\d+)\\s*[.:·—–-]?\\s*`, 'i'));
  const topic = prefix && title.slice(prefix[0].length);
  return topic ? { number: prefix[1], topic } : { number: '', topic: title };
}

export const FORMAT_NAME = { by_criteria: 'По пунктам', overall: 'Общая оценка' };
export const QTYPE_NAME = { file: 'Файл', text: 'Текст', choice: 'Выбор варианта' };
export const REASON_NAME = { manual: 'вручную', stats: 'по статистике', random: 'случайная', signal: 'по сигналу' };

const dt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const d = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

export const fmtDateTime = (iso) => (iso ? dt.format(new Date(iso)) : '—');
export const fmtDate = (iso) => (iso ? d.format(new Date(iso)) : '—');
export const fmtScore = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 2 }));
export const fmtSize = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
export const isPast = (iso) => iso && new Date(iso) <= new Date();

export function relDeadline(iso) {
  if (!iso) return '';
  const diff = new Date(iso) - new Date();
  const h = Math.round(Math.abs(diff) / 36e5);
  const days = Math.round(Math.abs(diff) / 864e5);
  const span = h < 24 ? `${h} ч` : `${days} дн.`;
  return diff >= 0 ? `через ${span}` : `${span} назад`;
}

export function toLocalInput(iso) {
  if (!iso) return '';
  const x = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
}

export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);

export function navigate(hash) {
  if (window.location.hash !== hash) window.location.hash = hash;
}

export function useLoad(path, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(path)
      .then((data) => n === seq.current && setState({ data, error: null, loading: false }))
      .catch((error) => n === seq.current && setState({ data: null, error, loading: false }));
  }, [path]);
  useEffect(load, [load, ...deps]);
  return { ...state, reload: load };
}

export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}
