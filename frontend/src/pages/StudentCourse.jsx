import { SUB_STATUS, SUB_TONE, fmtDateTime, fmtScore, relDeadline, useLoad } from '../lib';
import { Badge, Card, Contacts, Empty, ErrorBox, Loading } from '../ui';

export default function StudentCourse({ ctx }) {
  const { data, error, loading, reload } = useLoad('/student/courses');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const c = data.courses.find((x) => x.course_id === ctx.courseId);
  if (!c) return <ErrorBox error={{ message: 'Курс не найден' }} />;

  return (
    <div>
      <p className="muted">Группа {c.group_name}</p>
      <Card title="Задания">
        {c.assignments.length === 0 ? <Empty title="Заданий пока нет" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Задание</th><th>Сдать до</th><th>Статус</th><th className="num">Оценка</th><th /></tr></thead>
              <tbody>
                {c.assignments.map((t) => {
                  // пересдать можно до дедлайна и пока проверка не началась; без сдачи — можно и после (работа будет помечена поздней)
                  const canSubmit = t.status === 'published' && (!t.submission_id || (!t.overdue && ['submitted', 'awaiting_review'].includes(t.submission_status)));
                  return (
                    <tr key={t.id}>
                      <td><Badge tone="type">{t.type_name}</Badge> {t.submission_id ? <a href={`${ctx.base}/s/${t.submission_id}`}>{t.title}</a> : t.title}</td>
                      <td>{fmtDateTime(t.submission_deadline)}<div className={`small ${t.overdue && !t.submission_id ? 'text-error' : 'muted'}`}>{relDeadline(t.submission_deadline)}</div></td>
                      <td>{t.submission_status ? <Badge tone={SUB_TONE[t.submission_status]}>{SUB_STATUS[t.submission_status]}</Badge>
                        : <Badge tone={t.overdue ? 'error' : 'neutral'}>{t.overdue ? 'Не сдано' : 'Ждёт сдачи'}</Badge>}</td>
                      <td className="num">{t.final_score !== null ? <strong>{fmtScore(t.final_score)}</strong> : '—'}<span className="muted"> / {fmtScore(t.max_score)}</span></td>
                      <td className="right">
                        {canSubmit && t.token && <a className="btn btn-sm btn-primary" href={`#/f/${t.token}`}>{t.submission_id ? 'Пересдать' : 'Сдать'}</a>}
                        {t.submission_id && <a className="btn btn-sm btn-ghost" href={`${ctx.base}/s/${t.submission_id}`}>Открыть</a>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="К кому обращаться">
        {ctx.seniors.length ? ctx.seniors.map((p) => (
          <p key={p.email} className="small"><strong>{p.full_name}</strong>, старший ассистент · <Contacts person={p} /> · {p.email}</p>
        )) : <p className="muted small">Старший ассистент не назначен — пишите преподавателю.</p>}
        <p className="muted small">Вопрос по конкретной оценке — сначала проверяющему: его контакты есть в карточке проверенной работы.</p>
      </Card>
    </div>
  );
}
