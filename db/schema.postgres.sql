-- Схема БД системы проверки ДЗ (Hooves and horns), PostgreSQL 14+
-- Связи владения: ON DELETE CASCADE; прочие ссылки: RESTRICT (nullable — SET NULL).

CREATE TYPE member_role AS ENUM ('teacher', 'senior_assistant', 'assistant', 'student');
CREATE TYPE assignment_type AS ENUM ('hw', 'mini_test', 'test');
CREATE TYPE assignment_status AS ENUM ('draft', 'published', 'closed');
CREATE TYPE grading_format AS ENUM ('by_criteria', 'overall');
CREATE TYPE question_type AS ENUM ('file', 'text', 'choice');
CREATE TYPE submission_source AS ENUM ('form', 'staff_upload');
CREATE TYPE submission_status AS ENUM ('submitted', 'awaiting_review', 'in_review', 'reviewed', 'rechecking');
CREATE TYPE review_kind AS ENUM ('primary', 'recheck');
CREATE TYPE review_status AS ENUM ('assigned', 'in_progress', 'done');
CREATE TYPE recheck_reason AS ENUM ('manual', 'stats', 'random', 'signal');
CREATE TYPE grade_change_source AS ENUM ('gradebook', 'recheck');
CREATE TYPE notification_type AS ENUM ('criteria_updated', 'submission_reviewed', 'recheck_assigned', 'appeal_answered');
CREATE TYPE signal_status AS ENUM ('new', 'handled');
CREATE TYPE appeal_type AS ENUM ('question', 'appeal');
CREATE TYPE appeal_status AS ENUM ('open', 'answered', 'closed');

-- Аккаунт: один на человека, ролей не содержит
CREATE TABLE users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  password_hash text NOT NULL,
  telegram text,
  vk text,
  can_create_courses boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email = lower(email)),
  CHECK (email LIKE '%@hse.ru' OR email LIKE '%@edu.hse.ru')
);

-- Уведомления внутри системы
CREATE TABLE notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type notification_type NOT NULL,
  text text NOT NULL,
  link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

-- Курс (предмет в модуле)
CREATE TABLE courses (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  academic_year text NOT NULL,
  module smallint NOT NULL,
  created_by bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (module BETWEEN 1 AND 4)
);

-- Учебные группы курса
CREATE TABLE course_groups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id bigint NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  name text NOT NULL,
  UNIQUE (course_id, name)
);

-- Участие человека в курсе: в одном курсе ровно одна роль
CREATE TABLE course_members (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id bigint NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  group_id bigint REFERENCES course_groups (id) ON DELETE SET NULL,
  user_id bigint REFERENCES users (id) ON DELETE SET NULL,
  email text NOT NULL,
  full_name text NOT NULL,
  role member_role NOT NULL,
  can_create_assignments boolean NOT NULL DEFAULT false,
  can_recheck boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, email),
  UNIQUE (course_id, user_id),
  CHECK (role = 'student' OR group_id IS NULL),
  CHECK (email = lower(email))
);

-- Задание: ДЗ, МКР или КР
CREATE TABLE assignments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id bigint NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  type assignment_type NOT NULL,
  title text NOT NULL,
  description text,
  submission_deadline timestamptz NOT NULL,
  review_deadline timestamptz NOT NULL,
  grading_format grading_format NOT NULL,
  max_score numeric(4,2) NOT NULL DEFAULT 10,
  status assignment_status NOT NULL DEFAULT 'draft',
  created_by bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (max_score > 0 AND max_score <= 10),
  CHECK (review_deadline > submission_deadline)
);

-- Критерии; сумма max_points <= assignments.max_score — проверка в приложении
CREATE TABLE criteria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  title text NOT NULL,
  description text,
  solution text,
  max_points numeric(4,2) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (assignment_id, position),
  CHECK (max_points > 0)
);

-- Журнал изменений критериев
CREATE TABLE criteria_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  author_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  description text NOT NULL,
  before jsonb NOT NULL,
  after jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- Форма сдачи
CREATE TABLE submission_forms (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL UNIQUE REFERENCES assignments (id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  is_open boolean NOT NULL DEFAULT true
);

-- Поля формы: файл, текст, выбор варианта
CREATE TABLE form_questions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  form_id bigint NOT NULL REFERENCES submission_forms (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  type question_type NOT NULL,
  text text NOT NULL,
  options jsonb,
  is_required boolean NOT NULL DEFAULT true,
  UNIQUE (form_id, position),
  CHECK ((type = 'choice') = (options IS NOT NULL))
);

-- Лимит работ ассистента на задание
CREATE TABLE assistant_limits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  member_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  max_submissions integer NOT NULL,
  UNIQUE (assignment_id, member_id),
  CHECK (max_submissions >= 0)
);

-- Сигналы отклонений (Прод)
CREATE TABLE deviation_signals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  member_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  metric text NOT NULL,
  value numeric NOT NULL,
  status signal_status NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Работа студента по заданию; повторная сдача перезаписывает
CREATE TABLE submissions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  source submission_source NOT NULL DEFAULT 'form',
  status submission_status NOT NULL DEFAULT 'submitted',
  final_score numeric(4,2),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, student_id),
  CHECK (final_score IS NULL OR final_score >= 0)
);

-- Ответы на текстовые поля и выбор; файлы — в files
CREATE TABLE form_answers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  question_id bigint NOT NULL REFERENCES form_questions (id) ON DELETE RESTRICT,
  text_value text,
  choice_value text,
  UNIQUE (submission_id, question_id)
);

-- Файлы в хранилище: у файла ровно один владелец
CREATE TABLE files (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id bigint REFERENCES assignments (id) ON DELETE CASCADE,
  submission_id bigint REFERENCES submissions (id) ON DELETE CASCADE,
  question_id bigint REFERENCES form_questions (id) ON DELETE SET NULL,
  name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL,
  storage_path text NOT NULL UNIQUE,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(assignment_id, submission_id) = 1),
  CHECK (question_id IS NULL OR submission_id IS NOT NULL)
);

-- Скрытые комментарии: студенту не показываются
CREATE TABLE hidden_comments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  author_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Журнал изменений итоговой оценки
CREATE TABLE grade_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  old_score numeric(4,2),
  new_score numeric(4,2) NOT NULL,
  reason text NOT NULL,
  criterion_id bigint REFERENCES criteria (id) ON DELETE SET NULL,
  source grade_change_source NOT NULL,
  author_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- Проверка; перепроверка — ещё одна строка с kind = recheck
CREATE TABLE reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  reviewer_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  kind review_kind NOT NULL DEFAULT 'primary',
  status review_status NOT NULL DEFAULT 'assigned',
  assigned_by bigint REFERENCES course_members (id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  score numeric(4,2),
  comment text,
  CHECK (finished_at IS NULL OR started_at IS NOT NULL),
  CHECK (status <> 'done' OR score IS NOT NULL)
);

-- Баллы по пунктам (grading_format = by_criteria)
CREATE TABLE review_item_scores (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id bigint NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  criterion_id bigint NOT NULL REFERENCES criteria (id) ON DELETE RESTRICT,
  points numeric(4,2) NOT NULL,
  comment text,
  UNIQUE (review_id, criterion_id),
  CHECK (points >= 0)
);

-- Перепроверка: пара проверок и утверждённая оценка
CREATE TABLE rechecks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  first_review_id bigint NOT NULL REFERENCES reviews (id) ON DELETE RESTRICT,
  second_review_id bigint NOT NULL UNIQUE REFERENCES reviews (id) ON DELETE RESTRICT,
  initiated_by bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  reason recheck_reason NOT NULL,
  final_score numeric(4,2),
  approved_by bigint REFERENCES course_members (id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (first_review_id <> second_review_id),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL))
);

-- Вопросы и апелляции (Прод)
CREATE TABLE appeals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  student_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  type appeal_type NOT NULL,
  status appeal_status NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

-- Переписка по обращению (Прод)
CREATE TABLE appeal_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  appeal_id bigint NOT NULL REFERENCES appeals (id) ON DELETE CASCADE,
  author_id bigint NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX reviews_one_primary ON reviews (submission_id) WHERE kind = 'primary';
CREATE INDEX reviews_reviewer_status ON reviews (reviewer_id, status);
CREATE INDEX submissions_student ON submissions (student_id);
CREATE INDEX course_members_user ON course_members (user_id);
CREATE INDEX course_members_email ON course_members (email);
CREATE INDEX notifications_unread ON notifications (user_id) WHERE read_at IS NULL;

COMMENT ON TABLE users IS 'Аккаунт: один на человека, ролей не содержит';
COMMENT ON TABLE notifications IS 'Уведомления внутри системы';
COMMENT ON TABLE courses IS 'Курс (предмет в модуле)';
COMMENT ON TABLE course_groups IS 'Учебные группы курса';
COMMENT ON TABLE course_members IS 'Участие человека в курсе: в одном курсе ровно одна роль';
COMMENT ON TABLE assignments IS 'Задание: ДЗ, МКР или КР';
COMMENT ON TABLE criteria IS 'Критерии; сумма max_points <= assignments.max_score — проверка в приложении';
COMMENT ON TABLE criteria_changes IS 'Журнал изменений критериев';
COMMENT ON TABLE submission_forms IS 'Форма сдачи';
COMMENT ON TABLE form_questions IS 'Поля формы: файл, текст, выбор варианта';
COMMENT ON TABLE assistant_limits IS 'Лимит работ ассистента на задание';
COMMENT ON TABLE deviation_signals IS 'Сигналы отклонений (Прод)';
COMMENT ON TABLE submissions IS 'Работа студента по заданию; повторная сдача перезаписывает';
COMMENT ON TABLE form_answers IS 'Ответы на текстовые поля и выбор; файлы — в files';
COMMENT ON TABLE files IS 'Файлы в хранилище: у файла ровно один владелец';
COMMENT ON TABLE hidden_comments IS 'Скрытые комментарии: студенту не показываются';
COMMENT ON TABLE grade_changes IS 'Журнал изменений итоговой оценки';
COMMENT ON TABLE reviews IS 'Проверка; перепроверка — ещё одна строка с kind = recheck';
COMMENT ON TABLE review_item_scores IS 'Баллы по пунктам (grading_format = by_criteria)';
COMMENT ON TABLE rechecks IS 'Перепроверка: пара проверок и утверждённая оценка';
COMMENT ON TABLE appeals IS 'Вопросы и апелляции (Прод)';
COMMENT ON TABLE appeal_messages IS 'Переписка по обращению (Прод)';
