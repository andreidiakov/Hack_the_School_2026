-- Сгенерировано tools/gen_schemas.py из db/schema_def.py. Не редактировать вручную.
PRAGMA foreign_keys = ON;

-- Аккаунт: один на человека, ролей не содержит
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  telegram TEXT,
  vk TEXT,
  can_create_courses INTEGER NOT NULL DEFAULT 0 CHECK (can_create_courses IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (email = lower(email)),
  CHECK (email LIKE '%@hse.ru' OR email LIKE '%@edu.hse.ru')
);

-- Уведомления внутри системы
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('criteria_updated', 'submission_reviewed', 'recheck_assigned', 'appeal_answered')),
  text TEXT NOT NULL,
  link TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT
);

-- Курс (предмет в модуле)
CREATE TABLE courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  module INTEGER NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (module BETWEEN 1 AND 4)
);

-- Учебные группы курса
CREATE TABLE course_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  UNIQUE (course_id, name)
);

-- Участие человека в курсе: в одном курсе ровно одна роль
CREATE TABLE course_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES course_groups (id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('teacher', 'senior_assistant', 'assistant', 'student')),
  can_create_assignments INTEGER NOT NULL DEFAULT 0 CHECK (can_create_assignments IN (0, 1)),
  can_recheck INTEGER NOT NULL DEFAULT 0 CHECK (can_recheck IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (course_id, email),
  UNIQUE (course_id, user_id),
  CHECK (role = 'student' OR group_id IS NULL),
  CHECK (email = lower(email))
);

-- Задание: ДЗ, МКР или КР
CREATE TABLE assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('hw', 'mini_test', 'test')),
  title TEXT NOT NULL,
  description TEXT,
  submission_deadline TEXT NOT NULL,
  review_deadline TEXT NOT NULL,
  grading_format TEXT NOT NULL CHECK (grading_format IN ('by_criteria', 'overall')),
  max_score REAL NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
  created_by INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (max_score > 0 AND max_score <= 10),
  CHECK (review_deadline > submission_deadline)
);

-- Критерии; сумма max_points <= assignments.max_score — проверка в приложении
CREATE TABLE criteria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  solution TEXT,
  max_points REAL NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  UNIQUE (assignment_id, position),
  CHECK (max_points > 0)
);

-- Журнал изменений критериев
CREATE TABLE criteria_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  description TEXT NOT NULL,
  before TEXT NOT NULL,
  after TEXT NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Форма сдачи
CREATE TABLE submission_forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL UNIQUE REFERENCES assignments (id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  is_open INTEGER NOT NULL DEFAULT 1 CHECK (is_open IN (0, 1))
);

-- Поля формы: файл, текст, выбор варианта
CREATE TABLE form_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form_id INTEGER NOT NULL REFERENCES submission_forms (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('file', 'text', 'choice')),
  text TEXT NOT NULL,
  options TEXT,
  is_required INTEGER NOT NULL DEFAULT 1 CHECK (is_required IN (0, 1)),
  UNIQUE (form_id, position),
  CHECK ((type = 'choice') = (options IS NOT NULL))
);

-- Лимит работ ассистента на задание
CREATE TABLE assistant_limits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  max_submissions INTEGER NOT NULL,
  UNIQUE (assignment_id, member_id),
  CHECK (max_submissions >= 0)
);

-- Сигналы отклонений (Прод)
CREATE TABLE deviation_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'handled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Работа студента по заданию; повторная сдача перезаписывает
CREATE TABLE submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  source TEXT NOT NULL DEFAULT 'form' CHECK (source IN ('form', 'staff_upload')),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'awaiting_review', 'in_review', 'reviewed', 'rechecking')),
  final_score REAL,
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (assignment_id, student_id),
  CHECK (final_score IS NULL OR final_score >= 0)
);

-- Ответы на текстовые поля и выбор; файлы — в files
CREATE TABLE form_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES form_questions (id) ON DELETE RESTRICT,
  text_value TEXT,
  choice_value TEXT,
  UNIQUE (submission_id, question_id)
);

-- Файлы в хранилище: у файла ровно один владелец
CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER REFERENCES assignments (id) ON DELETE CASCADE,
  submission_id INTEGER REFERENCES submissions (id) ON DELETE CASCADE,
  question_id INTEGER REFERENCES form_questions (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (((assignment_id IS NOT NULL) + (submission_id IS NOT NULL)) = 1),
  CHECK (question_id IS NULL OR submission_id IS NOT NULL)
);

-- Скрытые комментарии: студенту не показываются
CREATE TABLE hidden_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Журнал изменений итоговой оценки
CREATE TABLE grade_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  old_score REAL,
  new_score REAL NOT NULL,
  reason TEXT NOT NULL,
  criterion_id INTEGER REFERENCES criteria (id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('gradebook', 'recheck')),
  author_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Проверка; перепроверка — ещё одна строка с kind = recheck
CREATE TABLE reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  kind TEXT NOT NULL DEFAULT 'primary' CHECK (kind IN ('primary', 'recheck')),
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'done')),
  assigned_by INTEGER REFERENCES course_members (id) ON DELETE SET NULL,
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_at TEXT,
  finished_at TEXT,
  score REAL,
  comment TEXT,
  CHECK (finished_at IS NULL OR started_at IS NOT NULL),
  CHECK (status <> 'done' OR score IS NOT NULL)
);

-- Баллы по пунктам (grading_format = by_criteria)
CREATE TABLE review_item_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  criterion_id INTEGER NOT NULL REFERENCES criteria (id) ON DELETE RESTRICT,
  points REAL NOT NULL,
  comment TEXT,
  UNIQUE (review_id, criterion_id),
  CHECK (points >= 0)
);

-- Перепроверка: пара проверок и утверждённая оценка
CREATE TABLE rechecks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  first_review_id INTEGER NOT NULL REFERENCES reviews (id) ON DELETE RESTRICT,
  second_review_id INTEGER NOT NULL UNIQUE REFERENCES reviews (id) ON DELETE RESTRICT,
  initiated_by INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (reason IN ('manual', 'stats', 'random', 'signal')),
  final_score REAL,
  approved_by INTEGER REFERENCES course_members (id) ON DELETE SET NULL,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (first_review_id <> second_review_id),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL))
);

-- Вопросы и апелляции (Прод)
CREATE TABLE appeals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('question', 'appeal')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'closed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at TEXT
);

-- Переписка по обращению (Прод)
CREATE TABLE appeal_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appeal_id INTEGER NOT NULL REFERENCES appeals (id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES course_members (id) ON DELETE RESTRICT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS reviews_one_primary ON reviews (submission_id) WHERE kind = 'primary';
CREATE INDEX IF NOT EXISTS reviews_reviewer_status ON reviews (reviewer_id, status);
CREATE INDEX IF NOT EXISTS submissions_student ON submissions (student_id);
CREATE INDEX IF NOT EXISTS course_members_user ON course_members (user_id);
CREATE INDEX IF NOT EXISTS course_members_email ON course_members (email);
CREATE INDEX IF NOT EXISTS notifications_unread ON notifications (user_id) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS reviews_submission ON reviews (submission_id);
CREATE INDEX IF NOT EXISTS submissions_assignment ON submissions (assignment_id, status);
CREATE INDEX IF NOT EXISTS assignments_course ON assignments (course_id);
CREATE INDEX IF NOT EXISTS course_members_course ON course_members (course_id, role);
