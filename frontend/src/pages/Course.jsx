import { ROLE, useLoad } from '../lib';
import { Badge, ErrorBox, Loading } from '../ui';
import { AssignmentList, AssignmentView } from './Assignments';
import AssignmentEditor from './AssignmentEditor';
import Queue from './Queue';
import Review from './Review';
import Gradebook from './Gradebook';
import Submission from './Submission';
import Stats from './Stats';
import { RecheckCompare, Rechecks } from './Rechecks';
import Members from './Members';
import CourseLayout from './CourseLayout';
import StudentCourse from './StudentCourse';

export default function Course({ courseId, sub, notifications }) {
  const { data, error, loading, reload } = useLoad(`/courses/${courseId}`);
  if (!data) return (
    <CourseLayout courseId={courseId} notifications={notifications}>
      {loading ? <Loading /> : <ErrorBox error={error} onRetry={reload} />}
    </CourseLayout>
  );
  const { course, perm, me } = data;
  const base = `#/c/${courseId}`;
  const ctx = { ...data, courseId, base, reload };

  let m;
  let page;
  let active = '';
  if (!perm.is_staff) {
    active = 'assignments';
    if ((m = sub.match(/^\/s\/(\d+)$/))) page = <Submission key={`s${m[1]}`} ctx={ctx} sid={Number(m[1])} />;
    else page = <StudentCourse ctx={ctx} />;
  } else if (sub === '' || sub === '/assignments') { active = 'assignments'; page = <AssignmentList ctx={ctx} />; }
  else if (sub === '/a/new') { active = 'assignments'; page = <AssignmentEditor key="new" ctx={ctx} />; }
  else if ((m = sub.match(/^\/a\/(\d+)\/edit$/))) { active = 'assignments'; page = <AssignmentEditor key={`e${m[1]}`} ctx={ctx} aid={Number(m[1])} />; }
  else if ((m = sub.match(/^\/a\/(\d+)$/))) { active = 'assignments'; page = <AssignmentView key={`a${m[1]}`} ctx={ctx} aid={Number(m[1])} />; }
  else if (sub === '/queue') { active = 'queue'; page = <Queue ctx={ctx} />; }
  else if ((m = sub.match(/^\/r\/(\d+)$/))) { active = 'queue'; page = <Review key={`r${m[1]}`} ctx={ctx} rid={Number(m[1])} />; }
  else if (perm.is_manager && (m = sub.match(/^\/gradebook(?:\/(\d+))?$/))) { active = 'gradebook'; page = <Gradebook ctx={ctx} assignmentId={Number(m[1]) || null} />; }
  else if ((m = sub.match(/^\/s\/(\d+)$/))) { active = perm.is_manager ? 'gradebook' : 'queue'; page = <Submission key={`s${m[1]}`} ctx={ctx} sid={Number(m[1])} />; }
  else if (sub === '/stats' && perm.is_manager) { active = 'stats'; page = <Stats ctx={ctx} />; }
  else if (sub === '/rechecks' && perm.can_recheck) { active = 'rechecks'; page = <Rechecks ctx={ctx} />; }
  else if ((m = sub.match(/^\/rechecks\/(\d+)$/)) && perm.can_recheck) { active = 'rechecks'; page = <RecheckCompare key={`c${m[1]}`} ctx={ctx} id={Number(m[1])} />; }
  else if (sub === '/members') { active = 'members'; page = <Members ctx={ctx} />; }
  else page = <ErrorBox error={{ message: 'Страница не найдена или недоступна для вашей роли' }} />;

  const items = perm.is_staff ? [
    { key: 'assignments', icon: 'works', label: 'Задания', href: `${base}/assignments` },
    { key: 'queue', icon: 'queues', label: 'Очередь проверки', href: `${base}/queue` },
    perm.is_manager && { key: 'gradebook', icon: 'gradebooks', label: 'Ведомость', href: `${base}/gradebook` },
    perm.is_manager && { key: 'stats', icon: 'stats', label: 'Статистика', href: `${base}/stats` },
    perm.can_recheck && { key: 'rechecks', icon: 'rechecks', label: 'Перепроверка', href: `${base}/rechecks` },
    { key: 'members', icon: 'members', label: 'Участники', href: `${base}/members` },
  ].filter(Boolean) : [
    { key: 'assignments', icon: 'works', label: 'Задания курса', href: base },
    { key: 'works', icon: 'gradebooks', label: 'Мои работы', href: '#/works' },
  ];

  return (
    <CourseLayout courseId={courseId} notifications={notifications} items={items} active={active}>
      <div className="course-head">
        <div>
          <h1>{course.title}</h1>
          <p className="muted">{course.academic_year}, модуль {course.module}</p>
        </div>
        <Badge tone={perm.is_staff ? 'info' : 'neutral'}>{ROLE[me.role]}</Badge>
      </div>
      {page}
    </CourseLayout>
  );
}
