export const LATEST_SCHEMA_VERSION = 4

/** 迁移前必须先能读到版本号，因此单独抽出 schema_meta 的最小 DDL。 */
export const SCHEMA_META_DDL = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`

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

/**
 * v3：为历史库补齐引用完整性。
 *
 * `schedule_overrides.target_course_id` 早期没有外键，删课或重导后残留悬空规则；
 * SQLite 无法给已有表追加外键，因此用触发器在删除课程时清理，并在升级时清一次存量。
 */
export const SCHEMA_V3_DDL = `
DELETE FROM schedule_overrides
WHERE target_course_id IS NOT NULL
  AND target_course_id NOT IN (SELECT id FROM courses);

CREATE TRIGGER IF NOT EXISTS trg_courses_prune_overrides
AFTER DELETE ON courses
BEGIN
  DELETE FROM schedule_overrides WHERE target_course_id = OLD.id;
END;
`

/**
 * 每张表的期望列（不含主键列），用于升级时对历史库做结构对账。
 *
 * `ddl` 为可直接拼进 `ALTER TABLE ... ADD COLUMN` 的定义片段。该清单与
 * `SCHEMA_V2_DDL` 的一致性由 `test/migrations.test.ts` 断言，避免两处漂移。
 */
export interface SchemaColumnSpec {
  name: string
  ddl: string
}

export const SCHEMA_COLUMN_SPECS: Record<string, SchemaColumnSpec[]> = {
  schema_meta: [
    { name: 'value', ddl: 'TEXT NOT NULL' },
    { name: 'updated_at', ddl: 'INTEGER NOT NULL' },
  ],
  semesters: [{ name: 'display_name', ddl: 'TEXT NOT NULL' }],
  semester_configs: [
    { name: 'first_week_monday', ddl: 'TEXT NOT NULL' },
    { name: 'total_weeks', ddl: 'INTEGER NOT NULL' },
    { name: 'total_sections', ddl: 'INTEGER NOT NULL' },
    { name: 'revision', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  ],
  section_times: [
    { name: 'start_minute', ddl: 'INTEGER NOT NULL' },
    { name: 'end_minute', ddl: 'INTEGER NOT NULL' },
  ],
  source_bindings: [
    { name: 'semester_id', ddl: 'INTEGER NOT NULL' },
    { name: 'source_term_label', ddl: 'TEXT' },
  ],
  import_batches: [
    { name: 'semester_id', ddl: 'INTEGER NOT NULL' },
    { name: 'school_id', ddl: 'TEXT NOT NULL' },
    { name: 'source_id', ddl: 'TEXT NOT NULL' },
    { name: 'source_term_id', ddl: 'TEXT NOT NULL' },
    { name: 'committed_at', ddl: 'INTEGER NOT NULL' },
    { name: 'saved_count', ddl: 'INTEGER NOT NULL' },
    { name: 'removed_count', ddl: 'INTEGER NOT NULL' },
  ],
  app_settings: [
    { name: 'active_semester_id', ddl: 'INTEGER' },
    { name: 'preferences_json', ddl: "TEXT NOT NULL DEFAULT '{}'" },
  ],
  courses: [
    { name: 'name', ddl: 'TEXT NOT NULL' },
    { name: 'teacher', ddl: 'TEXT' },
    { name: 'location', ddl: 'TEXT' },
    { name: 'day_of_week', ddl: 'INTEGER NOT NULL' },
    { name: 'start_section', ddl: 'INTEGER NOT NULL' },
    { name: 'end_section', ddl: 'INTEGER NOT NULL' },
    { name: 'semester_id', ddl: 'INTEGER NOT NULL' },
    { name: 'origin_type', ddl: "TEXT NOT NULL DEFAULT 'MANUAL'" },
    { name: 'import_batch_id', ddl: 'TEXT' },
    { name: 'source_entry_id', ddl: 'TEXT' },
  ],
  // course_weeks 的全部列都属于复合主键，建表时必然存在，无需对账
  course_weeks: [],
  course_tasks: [
    { name: 'course_id', ddl: 'INTEGER NOT NULL' },
    { name: 'title', ddl: 'TEXT NOT NULL' },
    { name: 'content', ddl: 'TEXT' },
    { name: 'deadline_epoch_millis', ddl: 'INTEGER NOT NULL' },
    { name: 'type', ddl: "TEXT NOT NULL DEFAULT 'HOMEWORK'" },
    { name: 'is_completed', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'created_at', ddl: 'INTEGER NOT NULL' },
  ],
  course_notes: [
    { name: 'semester_id', ddl: 'INTEGER NOT NULL' },
    { name: 'course_name', ddl: 'TEXT NOT NULL' },
    { name: 'note_text', ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: 'custom_color_index', ddl: 'INTEGER' },
    { name: 'updated_at', ddl: 'INTEGER NOT NULL' },
  ],
  schedule_overrides: [
    { name: 'semester_id', ddl: 'INTEGER NOT NULL' },
    { name: 'override_type', ddl: 'TEXT NOT NULL' },
    { name: 'target_course_id', ddl: 'INTEGER' },
    { name: 'target_week', ddl: 'INTEGER' },
    { name: 'source_date', ddl: 'TEXT' },
    { name: 'mapped_date', ddl: 'TEXT' },
    { name: 'override_location', ddl: 'TEXT' },
    { name: 'override_start_section', ddl: 'INTEGER' },
    { name: 'override_end_section', ddl: 'INTEGER' },
    { name: 'reason', ddl: 'TEXT' },
    { name: 'created_at', ddl: 'INTEGER NOT NULL' },
  ],
  campus_tasks: [
    { name: 'semester_id', ddl: 'INTEGER NOT NULL' },
    { name: 'title', ddl: 'TEXT NOT NULL' },
    { name: 'content', ddl: 'TEXT' },
    { name: 'deadline_epoch_millis', ddl: 'INTEGER NOT NULL' },
    { name: 'type', ddl: "TEXT NOT NULL DEFAULT 'CUSTOM'" },
    { name: 'is_completed', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'created_at', ddl: 'INTEGER NOT NULL' },
  ],
}

/**
 * v4：把业务不变式下沉到库级。
 *
 * 早期所有范围校验只存在于应用层：只要有一条写入路径漏掉校验（备份导入、云同步、测试辅助代码），
 * 库里就会留下 `day_of_week = 9` 或 `end_section < start_section` 的课程，
 * 渲染层只能 clamp，表现为课程被静默画到错误位置。SQLite 无法给已有表追加 CHECK，
 * 因此用 BEFORE INSERT/UPDATE 触发器实现同等约束，并在升级时先把存量脏数据修到合法范围。
 */
export const SCHEMA_V4_DDL = `
DROP TRIGGER IF EXISTS trg_courses_validate_insert;
DROP TRIGGER IF EXISTS trg_courses_validate_update;
DROP TRIGGER IF EXISTS trg_course_weeks_validate_insert;

UPDATE courses SET day_of_week = 1 WHERE day_of_week < 1;
UPDATE courses SET day_of_week = 7 WHERE day_of_week > 7;
UPDATE courses SET start_section = 1 WHERE start_section < 1;
UPDATE courses SET end_section = start_section WHERE end_section < start_section;
DELETE FROM course_weeks WHERE week < 1 OR week > 60;

CREATE TRIGGER IF NOT EXISTS trg_courses_validate_insert
BEFORE INSERT ON courses
WHEN NEW.day_of_week < 1 OR NEW.day_of_week > 7
  OR NEW.start_section < 1
  OR NEW.end_section < NEW.start_section
BEGIN
  SELECT RAISE(ABORT, '课程星期或节次不合法：星期必须在 1-7 之间，结束节次不得小于开始节次');
END;

CREATE TRIGGER IF NOT EXISTS trg_courses_validate_update
BEFORE UPDATE OF day_of_week, start_section, end_section ON courses
WHEN NEW.day_of_week < 1 OR NEW.day_of_week > 7
  OR NEW.start_section < 1
  OR NEW.end_section < NEW.start_section
BEGIN
  SELECT RAISE(ABORT, '课程星期或节次不合法：星期必须在 1-7 之间，结束节次不得小于开始节次');
END;

CREATE TRIGGER IF NOT EXISTS trg_course_weeks_validate_insert
BEFORE INSERT ON course_weeks
WHEN NEW.week < 1 OR NEW.week > 60
BEGIN
  SELECT RAISE(ABORT, '课程周次必须在 1-60 之间');
END;
`
