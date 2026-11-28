import { useEffect, useMemo, useRef, useState } from 'react';
import { api, publicFileUrl } from '../api';
import { Icon } from '../dashboardIcons';
import { fmtSize, isPast, plural, splitAssignmentTitle, useLoad } from '../lib';
import { Alert, Button, Card, ErrorBox, Loading, useApp } from '../ui';

const typeLabels = { hw: 'Домашнее задание', test: 'Контрольная работа', mini_test: 'Мини-контрольная работа' };
const deadlineFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const normalize = (value) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();

function StudentPicker({ students, selected, onSelect, disabled }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const field = useRef(null);
  const matches = useMemo(() => {
    const term = normalize(query);
    if (!term) return [];
    const words = term.split(/\s+/);
    const found = students.filter((student) => words.every((word) => normalize(student.full_name).includes(word)));
    const exact = found.findIndex((student) => normalize(student.full_name) === term);
    if (exact > 0) found.unshift(...found.splice(exact, 1));
    return found;
  }, [query, students]);
  const open = focused && !selected && matches.length > 0;

  useEffect(() => {
    if (open && active >= 0) document.getElementById(`pf-student-${matches[active]?.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, matches]);

  const select = (student) => {
    onSelect(student.id);
    setQuery('');
    setActive(-1);
  };

  return (
    <>
      <label htmlFor="pf-student" className="pf-label">Найдите себя в ведомости по фамилии</label>
      <div className={`pf-search${disabled ? ' is-disabled' : ''}`}>
        <Icon name="search" />
        <input id="pf-student" ref={field} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={open}
          disabled={disabled}
          aria-controls={open ? 'pf-results' : undefined}
          aria-activedescendant={open && matches[active] ? `pf-student-${matches[active].id}` : undefined}
          value={selected?.full_name ?? query} placeholder={disabled ? 'Сначала выберите группу' : 'Введите фамилию'}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={(e) => { onSelect(null); setQuery(e.target.value); setActive(-1); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setFocused(false); return; }
            if (!selected && ['ArrowDown', 'ArrowUp'].includes(e.key) && matches.length) {
              e.preventDefault();
              setFocused(true);
              setActive(e.key === 'ArrowDown' ? Math.min(active + 1, matches.length - 1) : Math.max(active - 1, 0));
            }
            if (open && e.key === 'Enter') {
              e.preventDefault();
              select(matches[active] ?? matches[0]);
            }
          }} />
        {selected && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onSelect(null); setQuery(''); field.current.focus(); }}>Изменить</button>}
      </div>
      {selected && <p className="pf-selected"><Icon name="check" />{selected.full_name}</p>}
      {open && <ul className="pf-results" id="pf-results" role="listbox" aria-label="Студенты">
        {matches.map((s, i) => <li key={s.id} id={`pf-student-${s.id}`} role="option" aria-selected={i === active}
          onMouseDown={(e) => e.preventDefault()} onClick={() => select(s)}>
          <span>{s.full_name}</span><small>{s.group}</small>
        </li>)}
      </ul>}
      {focused && query.trim() && !matches.length && <p className="pf-hint" role="status">По этому запросу никого не нашли.</p>}
      <p className="pf-hint">Нет себя в списке? Напишите старшему ассистенту, чтобы он добавил вас в курс.</p>
    </>
  );
}

function FileTile({ name }) {
  const extension = name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase();
  return <span className={`pf-file-tile${extension === 'PDF' ? ' pf-pdf' : ''}`} aria-hidden="true">{extension || <Icon name="works" />}</span>;
}

function FileQuestion({ question, files, onChange }) {
  const picker = useRef(null);
  const [dragging, setDragging] = useState(false);
  const remove = (index) => onChange(files.filter((_, i) => i !== index));
  return (
    <>
      <input type="file" multiple hidden ref={picker} aria-label={question.text}
        onChange={(e) => {
          const selected = Array.from(e.target.files);
          if (selected.length) onChange(selected);
          e.target.value = '';
        }} />
      <div className={`pf-upload${dragging ? ' is-dragging' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          if (!e.currentTarget.closest('fieldset').disabled) setDragging(true);
        }}
        onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = Array.from(e.dataTransfer.files);
          if (dropped.length && !e.currentTarget.closest('fieldset').disabled) onChange(dropped);
        }}>
        {files.length ? files.map((file, i) => (
          <div className="pf-file" key={i}>
            <FileTile name={file.name} />
            <div className="pf-file-text"><strong>{file.name}</strong>
              <span className="pf-selected"><Icon name="check" />Готов к отправке · {fmtSize(file.size)}</span>
            </div>
            <Button kind="secondary" onClick={() => picker.current.click()}>{files.length > 1 ? 'Заменить файлы' : 'Заменить'}</Button>
            <button type="button" className="icon-btn" aria-label={`Удалить ${file.name}`} onClick={() => remove(i)}><Icon name="trash" /></button>
          </div>
        )) : (
          <button type="button" className="pf-drop" onClick={() => picker.current.click()}>
            <span className="pf-upload-icon"><Icon name="upload" /></span>
            <span>Перетащите файлы сюда <strong>или выберите файлы</strong></span>
          </button>
        )}
      </div>
    </>
  );
}

export default function PublicForm({ token }) {
  const { me } = useApp() || {};
  const { data: form, error, loading, reload } = useLoad(`/public/forms/${token}`);
  const [memberChoice, setMemberChoice] = useState(null);
  const [groupChoice, setGroupChoice] = useState('');
  const [values, setValues] = useState({});
  const [files, setFiles] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);

  if (error) return <main className="public"><ErrorBox error={error} onRetry={reload} /></main>;
  if (loading || !form) return <Loading />;
  const a = form.assignment;
  const late = isPast(a.submission_deadline);
  const days = Math.ceil((new Date(a.submission_deadline) - Date.now()) / 86400000);
  const students = form.groups.filter((g) => String(g.id) === groupChoice)
    .flatMap((g) => g.students.map((s) => ({ ...s, group: g.name })));
  const memberId = memberChoice;
  const selected = students.find((student) => student.id === memberId);
  const missing = form.questions.filter((q) => q.is_required &&
    (q.type === 'file' ? !files[q.id]?.length : !values[q.id]?.trim()));
  const { number, topic } = splitAssignmentTitle(a.title, a.type);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.is_open || !selected || missing.length || busy) return;
    setSubmitError(null);
    const fd = new FormData();
    fd.append('member_id', selected.id);
    for (const q of form.questions) {
      if (q.type === 'file') (files[q.id] || []).forEach((file) => fd.append(`f_${q.id}`, file));
      else fd.append(`q_${q.id}`, values[q.id] || '');
    }
    setBusy(true);
    try {
      setSent(await api(`/public/forms/${token}/submit`, { method: 'POST', form: fd }));
      window.scrollTo({ top: 0 });
    } catch (err) {
      setSubmitError(err);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <main className="public pf-page">
        <Card className="sent pf-card">
          <div className="sent-mark" aria-hidden="true">✓</div>
          <h1>{sent.resubmitted ? 'Работа пересдана' : 'Работа сдана'}</h1>
          <p><strong>{sent.student}</strong> · {sent.assignment}</p>
          <p className="muted">Принята {deadlineFormat.format(new Date(sent.submitted_at))}.{sent.late && ' Сдано после дедлайна.'}</p>
          {me ? <a href="#/">Личный кабинет</a> :
            <p className="small">Чтобы следить за оценкой, <a href="#/login">войдите</a> или <a href="#/register">зарегистрируйтесь</a>.</p>}
          <Button kind="secondary" onClick={() => { setSent(null); setFiles({}); setValues({}); }}>Вернуться к форме</Button>
        </Card>
      </main>
    );
  }

  return (
    <main className="public pf-page">
      <div className="public-head">
        <span>{form.course.title}</span>
        <a href={me ? '#/' : '#/login'}>{me ? 'Личный кабинет' : 'Войти'}</a>
      </div>
      <header className="pf-heading">
        <p className="pf-type">{typeLabels[a.type] || a.type_name}{number && ` ${number}`}</p>
        <h1>{topic}</h1>
        <div className="pf-badges">
          <span><Icon name="clock" />Дедлайн: {deadlineFormat.format(new Date(a.submission_deadline))}</span>
          {form.is_open && (late ? <span className="pf-late">Дедлайн прошёл</span> :
            <span className="pf-current">{days <= 1 ? 'Осталось меньше суток' : `Осталось ${days} ${plural(days, 'день', 'дня', 'дней')}`}</span>)}
        </div>
      </header>
      {!form.is_open && <Alert tone="warn">Приём работ по этому заданию закрыт.</Alert>}
      {form.is_open && late && <Alert tone="warn">Работу можно сдать. Она будет отмечена как поздняя.</Alert>}
      {(a.description || form.files.length > 0) && (
        <section className="pf-card pf-assignment" aria-label="Условие задания">
          {a.description && <div className="pf-instruction"><h2>Условие задания</h2><p className="pre">{a.description}</p></div>}
          {form.files.map((file) => (
            <div className="pf-file" key={file.id}>
              <FileTile name={file.name} />
              <div className="pf-file-text"><strong>{!a.description && form.files.length === 1 ? 'Условие задания' : file.name}</strong>
                <span>{!a.description && form.files.length === 1 ? file.name : fmtSize(file.size_bytes)}</span>
              </div>
              <a className="btn btn-secondary" href={publicFileUrl(token, file.id)} target="_blank" rel="noreferrer" aria-label={`Открыть ${file.name}`}>Открыть</a>
            </div>
          ))}
        </section>
      )}
      {form.is_open && (
        <form className="pf-card pf-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            <section className="pf-step">
              <h2><span aria-hidden="true">1</span>Кто сдаёт</h2>
              <label htmlFor="pf-group" className="pf-label">Группа <span aria-hidden="true">· обязательно</span></label>
              <div className="pf-group-select">
                <select id="pf-group" required value={groupChoice} onChange={(e) => { setGroupChoice(e.target.value); setMemberChoice(null); }}>
                  <option value="" disabled>Сначала выберите группу</option>
                  {form.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
              </div>
              <div className="pf-student-select">
                <StudentPicker key={groupChoice || 'no-group'} students={students} selected={selected} onSelect={setMemberChoice} disabled={!groupChoice} />
              </div>
            </section>
            {form.questions.map((q, index) => (
              <section className="pf-step" key={q.id}>
                <h2 id={`pf-question-${q.id}`}><span aria-hidden="true">{index + 2}</span>{q.text}{!q.is_required && <small>необязательно</small>}</h2>
                {q.type === 'file' && <FileQuestion question={q} files={files[q.id] || []}
                  onChange={(next) => setFiles((prev) => ({ ...prev, [q.id]: next }))} />}
                {q.type === 'text' && (
                  <textarea rows={3} aria-labelledby={`pf-question-${q.id}`} required={q.is_required} value={values[q.id] || ''}
                    onChange={(e) => setValues({ ...values, [q.id]: e.target.value })} />
                )}
                {q.type === 'choice' && (
                  <div className="choices" role="group" aria-labelledby={`pf-question-${q.id}`}>
                    {q.options.map((o) => <label key={o} className="check">
                      <input type="radio" name={`q${q.id}`} value={o} required={q.is_required}
                        checked={values[q.id] === o} onChange={() => setValues({ ...values, [q.id]: o })} />{o}
                    </label>)}
                  </div>
                )}
              </section>
            ))}
            <div className="pf-step pf-submit">
              <div role="alert"><ErrorBox error={submitError} /></div>
              <Button type="submit" disabled={busy || !selected || !!missing.length}>{busy ? 'Отправляем…' : 'Сдать работу'}</Button>
              {(!selected || missing.length > 0) && <ul className="pf-checklist">
                {!selected && <li>Выбрать себя</li>}
                {missing.map((q) => <li key={q.id}>{q.type === 'file' ? 'Прикрепить файл' : q.text}</li>)}
              </ul>}
            </div>
          </fieldset>
        </form>
      )}
    </main>
  );
}
