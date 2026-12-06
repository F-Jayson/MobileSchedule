export const LATEST_SCHEMA_VERSION = 2

/**
 * 12 张核心业务表 + 元数据表，完整对应移动端 Room v4 关系模型并扩展桌面统一偏好字段。
 */
export const SCHEMA_V2_DDL = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS semesters (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  display_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS semester_configs (
  semester_id INTEGER NOT NULL PRIMARY KEY,
  first_week_monday TEXT NOT NULL,
  total_weeks INTEGER NOT NULL,
  total_sections INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY(semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS section_times (
  semester_id INTEGER NOT NULL,
  section INTEGER NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  PRIMARY KEY(semester_id, section),
  FOREIGN KEY(semester_id) REFERENCES semester_configs(semester_id) ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS source_bindings (
  school_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_term_id TEXT NOT NULL,
  semester_id INTEGER NOT NULL,
  source_term_label TEXT,
  PRIMARY KEY(school_id, source_id, source_term_id),
  FOREIGN KEY(semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_source_bindings_semester_id ON source_bindings(semester_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_source_bindings_composite
  ON source_bindings(school_id, source_id, source_term_id, semester_id);

CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT NOT NULL PRIMARY KEY,
  semester_id INTEGER NOT NULL,
  school_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_term_id TEXT NOT NULL,
  committed_at INTEGER NOT NULL,
  saved_count INTEGER NOT NULL,
  removed_count INTEGER NOT NULL,
  FOREIGN KEY(school_id, source_id, source_term_id, semester_id)
    REFERENCES source_bindings(school_id, source_id, source_term_id, semester_id)
    ON UPDATE NO ACTION ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_import_batches_scope
  ON import_batches(school_id, source_id, source_term_id, semester_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_import_batches_id_semester
  ON import_batches(id, semester_id);

CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER NOT NULL PRIMARY KEY CHECK (id = 0),
  active_semester_id INTEGER,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY(active_semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_app_settings_active_semester_id ON app_settings(active_semester_id);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  name TEXT NOT NULL,
  teacher TEXT,
  location TEXT,
  day_of_week INTEGER NOT NULL,
  start_section INTEGER NOT NULL,
  end_section INTEGER NOT NULL,
  semester_id INTEGER NOT NULL,
  origin_type TEXT NOT NULL DEFAULT 'MANUAL',
  import_batch_id TEXT,
  source_entry_id TEXT,
  FOREIGN KEY(semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE RESTRICT,
  FOREIGN KEY(import_batch_id, semester_id)
    REFERENCES import_batches(id, semester_id)
    ON UPDATE NO ACTION ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_courses_semester_id ON courses(semester_id);
CREATE INDEX IF NOT EXISTS idx_courses_import_batch_semester ON courses(import_batch_id, semester_id);

CREATE TABLE IF NOT EXISTS course_weeks (
  course_id INTEGER NOT NULL,
  week INTEGER NOT NULL,
  PRIMARY KEY(course_id, week),
  FOREIGN KEY(course_id) REFERENCES courses(id) ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS course_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  course_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT,
  deadline_epoch_millis INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'HOMEWORK',
  is_completed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(course_id) REFERENCES courses(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_course_tasks_course_id ON course_tasks(course_id);
CREATE INDEX IF NOT EXISTS idx_course_tasks_deadline ON course_tasks(deadline_epoch_millis);

CREATE TABLE IF NOT EXISTS course_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  semester_id INTEGER NOT NULL,
  course_name TEXT NOT NULL,
  note_text TEXT NOT NULL DEFAULT '',
  custom_color_index INTEGER,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_course_notes_semester_id ON course_notes(semester_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_course_notes_semester_course
  ON course_notes(semester_id, course_name);

CREATE TABLE IF NOT EXISTS schedule_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  semester_id INTEGER NOT NULL,
  override_type TEXT NOT NULL,
  target_course_id INTEGER,
  target_week INTEGER,
  source_date TEXT,
  mapped_date TEXT,
  override_location TEXT,
  override_start_section INTEGER,
  override_end_section INTEGER,
  reason TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_schedule_overrides_semester_id ON schedule_overrides(semester_id);
CREATE INDEX IF NOT EXISTS idx_schedule_overrides_semester_week
  ON schedule_overrides(semester_id, target_week);
CREATE INDEX IF NOT EXISTS idx_schedule_overrides_semester_source_date
  ON schedule_overrides(semester_id, source_date);

CREATE TABLE IF NOT EXISTS campus_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  semester_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT,
  deadline_epoch_millis INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'CUSTOM',
  is_completed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(semester_id) REFERENCES semesters(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_campus_tasks_semester_id ON campus_tasks(semester_id);
CREATE INDEX IF NOT EXISTS idx_campus_tasks_deadline ON campus_tasks(deadline_epoch_millis);
`
