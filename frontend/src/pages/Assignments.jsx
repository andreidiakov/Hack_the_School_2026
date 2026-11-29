import { useRef, useState } from 'react';
import { api, fileUrl } from '../api';
import {
  A_STATUS, A_TONE, FORMAT_NAME, QTYPE_NAME, REVIEW_STATUS, REVIEW_TONE, ROLE, SUB_STATUS, SUB_TONE,
  fmtDateTime, fmtScore, fmtSize, isPast, navigate, plural, relDeadline, useLoad,
} from '../lib';
import { CriteriaText, countCriteria, firstLine } from '../rubric';
import { Alert, Badge, Button, Card, Confirm, Empty, ErrorBox, LinkButton, Loading, useApp } from '../ui';

export function AssignmentList({ ctx }) {
  const { data, error, loading, reload } = useLoad(`/courses/${ctx.courseId}/assignments`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div>
      <div className="section-head">
        <h2>Задания</h2>
        {ctx.perm.can_create_assignments && <LinkButton kind="primary" href={`${ctx.base}/a/new`}>Новое задание</LinkButton>}
      </div>
      {data.items.length === 0 ? (
        <Empty title="Заданий пока нет">Создайте первое задание: критерии, два дедлайна и форма сдачи — в одном месте.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table clickable">
            <thead>
              <tr><th>Задание</th><th>Статус</th><th>Сдача</th><th>Проверка до</th><th className="num">Сдали</th>
                <th className="num">Проверено</th><th className="num">Не распределено</th></tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id} onClick={() => navigate(`${ctx.base}/a/${a.id}`)}>
                  <td><Badge tone="type">{a.type_name}</Badge> <a href={`${ctx.base}/a/${a.id}`}>{a.title}</a></td>
                  <td><Badge tone={A_TONE[a.status]}>{A_STATUS[a.status]}</Badge></td>
                  <td>{fmtDateTime(a.submission_deadline)}<div className="muted small">{relDeadline(a.submission_deadline)}</div></td>
                  <td>{fmtDateTime(a.review_deadline)}</td>
                  <td className="num">{a.submitted} / {a.students}</td>
                  <td className="num">{a.reviewed}</td>
                  <td className="num">{a.undistributed ? <Badge tone="warn">{a.undistributed}</Badge> : '0'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FormLink({ token }) {
  const { toast } = useApp();
  const url = `${window.location.origin}${window.location.pathname}#/f/${token}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована — отправьте её в чат группы'); }
    catch { toast('Не удалось скопировать — выделите ссылку вручную', 'error'); }
  };
  return (
    <div className="form-link">
      <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Ссылка на форму сдачи" />
      <Button small onClick={copy}>Копировать</Button>
      <LinkButton small href={`#/f/${token}`} target="_blank">Открыть</LinkButton>
    </div>
  );
}

function AssignmentFiles({ a, canEdit, onChange }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useApp();
  const upload = async (files) => {
    if (!files.length) return;
    const fd = new FormData();
    [...files].forEach((f) => fd.append('files', f));
    setBusy(true);
    try { await api(`/assignments/${a.id}/files`, { method: 'POST', form: fd }); onChange(); }
    catch (e) { toast(e.message, 'error'); }
    finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  const remove = async (fid) => {
    try { await api(`/assignments/${a.id}/files/${fid}`, { method: 'DELETE' }); onChange(); }
    catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div>
      {a.files.length === 0 && <p className="muted">Файлов нет</p>}
      <ul className="files">
        {a.files.map((f) => (
          <li key={f.id}>
            <a href={fileUrl(f.id)} target="_blank" rel="noreferrer">{f.name}</a>
            <span className="muted"> · {fmtSize(f.size_bytes)} </span>
            {canEdit && <button type="button" className="link-danger" onClick={() => remove(f.id)}>удалить</button>}
          </li>
        ))}
      </ul>
      {canEdit && (
        <label className="btn btn-secondary btn-sm">
          {busy ? 'Загружаем…' : 'Добавить файлы'}
          <input ref={input} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
        </label>
      )}
    </div>
  );
}

function Distribution({ a, ctx }) {
  const { toast } = useApp();
  const { data, error, loading, reload } = useLoad(`/assignments/${a.id}/distribution`);
  const [limits, setLimits] = useState({});
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const undistributed = data.submissions.filter((s) => s.status === 'submitted').length;

  const run = async () => {
    try {
      const r = await api(`/assignments/${a.id}/distribute`, { method: 'POST' });
      toast(r.left ? `Распределено: ${r.assigned}. Не хватило лимитов для ${r.left}.` : `Распределено работ: ${r.assigned}`, r.left ? 'warn' : 'ok');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };
  const saveLimit = async (memberId) => {
    try {
      await api(`/assignments/${a.id}/limits`, { method: 'PUT', body: { member_id: memberId, max_submissions: limits[memberId] ?? '' } });
      toast('Лимит сохранён');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };
  const reassign = async (reviewId, memberId) => {
    try {
      await api(`/reviews/${reviewId}/reassign`, { method: 'POST', body: { member_id: Number(memberId) } });
      toast('Проверка передана');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <Card title="Распределение" actions={
      <Button small onClick={run} disabled={!undistributed}>
        {undistributed ? `Распределить сейчас (${undistributed})` : 'Всё распределено'}
      </Button>}>
      <p className="muted small">
        Каждая новая работа сразу получает проверяющего: поровну, с чередованием проверяющих у студента и с учётом лимитов.
        Работы без проверяющего бывают, только если у всех кончились лимиты, — их можно распределить кнопкой.
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Проверяющий</th><th className="num">Назначено</th><th className="num">Проверено</th><th>Лимит на задание</th></tr></thead>
          <tbody>
            {data.reviewers.map((r) => (
              <tr key={r.member_id}>
                <td>{r.full_name} <span className="muted small">{ROLE[r.role].toLowerCase()}</span></td>
                <td className="num">{r.assigned}</td>
                <td className="num">{r.done}</td>
                <td>
                  <div className="inline">
                    <input type="number" min="0" className="input-xs" placeholder="без лимита"
                      value={limits[r.member_id] ?? (r.max_limit ?? '')}
                      onChange={(e) => setLimits({ ...limits, [r.member_id]: e.target.value })} />
                    <Button kind="ghost" small onClick={() => saveLimit(r.member_id)}>Сохранить</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4 className="subhead">Работы</h4>
      {data.submissions.length === 0 ? <p className="muted">Пока никто не сдал.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Студент</th><th>Группа</th><th>Сдана</th><th>Статус</th><th>Проверяющий</th><th className="num">Оценка</th></tr></thead>
            <tbody>
              {data.submissions.map((s) => (
                <tr key={s.id}>
                  <td><a href={`${ctx.base}/s/${s.id}`}>{s.student}</a></td>
                  <td>{s.group_name}</td>
                  <td>{fmtDateTime(s.submitted_at)}{isPast(a.submission_deadline) && s.submitted_at > a.submission_deadline && <Badge tone="warn">поздно</Badge>}</td>
                  <td><Badge tone={SUB_TONE[s.status]}>{SUB_STATUS[s.status]}</Badge></td>
                  <td>
                    {!s.review_id ? <span className="muted">—</span> : s.review_status === 'done' ? s.reviewer : (
                      <select value={s.reviewer_id} onChange={(e) => reassign(s.review_id, e.target.value)} aria-label="Проверяющий">
                        {data.staff.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                      </select>
                    )}
                    {s.review_status && s.review_status !== 'done' && <Badge tone={REVIEW_TONE[s.review_status]}>{REVIEW_STATUS[s.review_status]}</Badge>}
                  </td>
                  <td className="num">{fmtScore(s.final_score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function AssignmentView({ ctx, aid }) {
  const { toast } = useApp();
  const { data: a, error, loading, reload } = useLoad(`/assignments/${aid}`);
  const [confirm, setConfirm] = useState(null);
  if (loading && !a) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const canEdit = ctx.perm.can_create_assignments;
  const act = async (path, method, msg, after) => {
    try { await api(`/assignments/${aid}${path}`, { method }); toast(msg); after ? after() : reload(); }
    catch (e) { toast(e.message, 'error'); }
  };
  const total = a.criteria.reduce((s, c) => s + c.max_points, 0);

  const studentForm = a.form ? `#/f/${a.form.token}` : null;
  const nav = [['view-main', 'Основное'], ['view-criteria', `Задачи и критерии · ${a.criteria.length}`], ['view-form', 'Форма сдачи']];

  return (
    <div className="assignment-view">
      <a className="back" href={`${ctx.base}/assignments`}>← Все задания</a>
      <header className="assignment-view-head">
        <h2>{a.title}</h2><Badge tone={A_TONE[a.status]}>{A_STATUS[a.status]}</Badge>
      </header>
      {a.status === 'draft' && <Alert>Это черновик: студенты его не видят, а ссылка на форму появится после публикации.</Alert>}
      <div className="assignment-view-layout">
        <div className="assignment-view-main">
          <section id="view-main"><Card title="Основное">
            {a.files.length > 0 && <div className="assignment-view-files">
              {a.files.map((file) => <div className="assignment-view-file" key={file.id}>
                <span className="assignment-view-pdf">PDF</span>
                <span className="assignment-view-file-name"><small>Условие</small><strong>{file.name}</strong></span>
                <LinkButton kind="secondary" href={fileUrl(file.id)} target="_blank" rel="noreferrer">Открыть</LinkButton>
              </div>)}
            </div>}
            {a.description ? <p className="pre assignment-view-description">{a.description}</p> : a.files.length === 0 && <p className="muted">Условие пока не добавлено.</p>}
            {canEdit && a.files.length === 0 && <AssignmentFiles a={a} canEdit onChange={reload} />}
            <div className="assignment-view-deadlines">
              <div><span>Сдача студентами</span><strong>{fmtDateTime(a.submission_deadline)}</strong><small>{relDeadline(a.submission_deadline)}</small></div>
              <div><span>Проверка ассистентами</span><strong>{fmtDateTime(a.review_deadline)}</strong><small>После срока сдачи</small></div>
            </div>
            {canEdit && a.files.length > 0 && <details className="assignment-view-manage-files">
              <summary>Управление файлами условия</summary><AssignmentFiles a={a} canEdit onChange={reload} />
            </details>}
          </Card></section>

          <section id="view-criteria"><Card title="Задачи и критерии" actions={a.grading_format === 'by_criteria'
            ? <span>Итого за {a.type_name}: <strong>{fmtScore(total)} {plural(Math.round(total), 'балл', 'балла', 'баллов')}</strong></span>
            : <span>Общая оценка до <strong>{fmtScore(a.max_score)}</strong></span>}>
            <p className="muted small assignment-view-intro">{a.grading_format === 'by_criteria'
              ? 'Каждая задача оценивается отдельно. Раскройте задачу, чтобы увидеть решение и критерии.'
              : 'Проверяющий ставит одну оценку, задачи ниже — подсказка.'}</p>
            {a.criteria.length === 0 ? <p className="muted">Критериев нет — проверяющий ставит общую оценку.</p> : (
              <div className="assignment-view-criteria">
                {a.criteria.map((c, i) => {
                  const n = countCriteria(c.description);
                  const preview = [firstLine(c.solution), n ? `${n} ${plural(n, 'критерий', 'критерия', 'критериев')}` : ''].filter(Boolean).join(' · ');
                  return <details className="assignment-view-criterion" key={c.id} open={i === 0 && a.criteria.length <= 3}>
                    <summary>
                      <strong>{c.title}</strong>
                      <span className="assignment-view-criterion-preview">{preview}</span>
                      {'solution' in c && !c.solution ? <span className="rubric-flag">Нет решения</span> : <span />}
                      <b>{fmtScore(c.max_points)} б.</b><span className="assignment-view-chevron" aria-hidden="true">⌄</span>
                    </summary>
                    <div className="assignment-view-criterion-body">
                      {c.solution && <><h4>Правильные решения</h4><p className="pre assignment-view-solution">{c.solution}</p></>}
                      {c.description ? <><h4>Критерии</h4><CriteriaText text={c.description} /></> : <p className="muted small">Критериев нет.</p>}
                    </div>
                  </details>;
                })}
              </div>
            )}
            {a.changes?.length > 0 && <details id="view-history" className="assignment-view-history"><summary>История изменений</summary>
              <ul className="plain-list small">{a.changes.map((ch) => <li key={ch.id}>{fmtDateTime(ch.changed_at)} — {ch.author}: {ch.description}</li>)}</ul>
            </details>}
          </Card></section>

          <section id="view-form"><Card title="Форма сдачи" actions={studentForm && <a href={studentForm} target="_blank" rel="noreferrer">Как видит студент →</a>}>
            <ul className="assignment-view-questions">
              {a.questions.map((q) => <li key={q.id}><span>{q.type === 'file' ? '▤' : '☰'}</span><strong>{q.text}</strong>
                <small>{QTYPE_NAME[q.type]}{q.is_required ? ' · обязательно' : ' · необязательно'}</small></li>)}
            </ul>
            <p className="muted small">ФИО и группу студент выбирает из ведомости.</p>
          </Card></section>
        </div>
        <aside className="assignment-view-side">
          <Card title={a.status === 'published' ? 'Задание опубликовано' : A_STATUS[a.status]}>
            <p className="muted small">{a.status === 'draft' ? 'Черновик видят только сотрудники.'
              : a.status === 'published' ? 'Студенты видят задание и могут сдавать работы.' : 'Студенты видят задание, приём работ закрыт.'}</p>
            <dl>
              <dt>Сдача</dt><dd>{fmtDateTime(a.submission_deadline)}</dd>
              <dt>Проверка</dt><dd>{fmtDateTime(a.review_deadline)}</dd>
              <dt>Задач</dt><dd>{a.criteria.length}</dd>
              <dt>Максимум</dt><dd>{fmtScore(a.max_score)} баллов</dd>
            </dl>
            {canEdit && <div className="stack">
              <LinkButton href={`${ctx.base}/a/${aid}/edit`}>Редактировать</LinkButton>
              {a.status === 'draft' && <Button kind="secondary" onClick={() => act('/publish', 'POST', 'Задание опубликовано')}>Опубликовать</Button>}
              {a.status === 'published' && <Button kind="secondary" onClick={() => setConfirm({ text: 'Закрыть приём работ? Форма перестанет принимать сдачи.', yes: 'Закрыть', run: () => act('/close', 'POST', 'Приём работ закрыт') })}>Закрыть приём</Button>}
              {a.status === 'closed' && <Button kind="secondary" onClick={() => act('/reopen', 'POST', 'Приём работ снова открыт')}>Открыть приём</Button>}
              {a.status === 'draft' && !a.has_submissions && <Button kind="danger" onClick={() => setConfirm({ text: 'Удалить черновик?', yes: 'Удалить', danger: true, run: () => act('', 'DELETE', 'Черновик удалён', () => navigate(`${ctx.base}/assignments`)) })}>Удалить черновик</Button>}
            </div>}
            {studentForm && <LinkButton kind="secondary" href={studentForm} target="_blank" rel="noreferrer">Предпросмотр для студента</LinkButton>}
            {a.status !== 'draft' && a.form && <FormLink token={a.form.token} />}
          </Card>
          <nav aria-label="Разделы задания" className="assignment-editor-nav">
            {nav.map(([id, label]) => <button type="button" key={id}
              onClick={() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>{label}</button>)}
            {!!a.changes?.length && <button type="button" onClick={() => document.getElementById('view-history')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>История изменений</button>}
          </nav>
        </aside>
      </div>
      {ctx.perm.is_manager && a.status !== 'draft' && <Distribution a={a} ctx={ctx} />}
      {confirm && <Confirm text={confirm.text} yes={confirm.yes} danger={confirm.danger} onYes={confirm.run} onClose={() => setConfirm(null)} />}
    </div>
  );
}
