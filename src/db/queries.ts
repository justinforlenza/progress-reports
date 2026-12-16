export type Group = { id: number; name: string; active: number }
export type Student = {
  id: number
  group_id: number
  first_name: string
  last_name: string
  active: number
}
export type StudentRow = Student & { group_name: string }
export type Parent = { name: string | null; email: string | null; phone: string | null }

export const latestBatch = (db: D1Database) =>
  db
    .prepare('SELECT id, week_of, status FROM batches ORDER BY week_of DESC LIMIT 1')
    .first<{ id: number; week_of: string; status: string }>()

export const listGroups = async (db: D1Database) =>
  (await db.prepare('SELECT * FROM groups ORDER BY active DESC, name').all<Group>()).results

export const createGroup = (db: D1Database, name: string) =>
  db.prepare('INSERT INTO groups (name) VALUES (?)').bind(name).run()

export const updateGroup = async (db: D1Database, id: number, name: string, active: number) =>
  (
    await db
      .prepare('UPDATE groups SET name = ?, active = ? WHERE id = ?')
      .bind(name, active, id)
      .run()
  ).meta.changes > 0

export const listStudents = async (db: D1Database) =>
  (
    await db
      .prepare(
        `SELECT s.*, g.name AS group_name FROM students s JOIN groups g ON g.id = s.group_id
         ORDER BY g.name, s.active DESC, s.last_name, s.first_name`,
      )
      .all<StudentRow>()
  ).results

export const listParents = async (db: D1Database) =>
  (
    await db
      .prepare('SELECT student_id, name, email, phone FROM parents ORDER BY id')
      .all<Parent & { student_id: number }>()
  ).results

export const getStudent = (db: D1Database, id: number) =>
  db.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<Student>()

export const getParents = async (db: D1Database, studentId: number) =>
  (
    await db
      .prepare('SELECT name, email, phone FROM parents WHERE student_id = ? ORDER BY id')
      .bind(studentId)
      .all<Parent>()
  ).results

type StudentInput = Omit<Student, 'id' | 'active'> & { parents: Parent[] }

// One batch = one transaction, so a student never ends up without their parents.
// The parent rows find the new student with max(id): safe inside the transaction.
// One transaction, so a bulk upload saves every student or none.
export const createStudents = (db: D1Database, list: StudentInput[]) =>
  db.batch(
    list.flatMap((s) => [
      db
        .prepare('INSERT INTO students (group_id, first_name, last_name) VALUES (?, ?, ?)')
        .bind(s.group_id, s.first_name, s.last_name),
      ...s.parents.map((p) =>
        db
          .prepare(
            'INSERT INTO parents (student_id, name, email, phone) SELECT max(id), ?, ?, ? FROM students',
          )
          .bind(p.name, p.email, p.phone),
      ),
    ]),
  )

export const updateStudent = (db: D1Database, id: number, s: StudentInput & { active: number }) =>
  db.batch([
    db
      .prepare(
        'UPDATE students SET group_id = ?, first_name = ?, last_name = ?, active = ? WHERE id = ?',
      )
      .bind(s.group_id, s.first_name, s.last_name, s.active, id),
    db.prepare('DELETE FROM parents WHERE student_id = ?').bind(id),
    ...s.parents.map((p) =>
      db
        .prepare('INSERT INTO parents (student_id, name, email, phone) VALUES (?, ?, ?, ?)')
        .bind(id, p.name, p.email, p.phone),
    ),
  ])

export type Batch = { id: number; week_of: string; status: string; sent_at: string | null }
export type ReportRow = {
  student_id: number
  first_name: string
  last_name: string
  group_id: number
  group_name: string
  days_present: number | null
  days_absent: number | null
  days_late: number | null
  grade: string | null
  anecdotal: string | null
  skip: number
  sent_at: string | null
  send_error: string | null
  queued_at: string | null
  complete: number
  locked: number
}
export type ReportInput = Pick<
  ReportRow,
  'days_present' | 'days_absent' | 'days_late' | 'grade' | 'anecdotal' | 'skip'
>

// Monday on or before the given YYYY-MM-DD date.
const MONDAY = "date(?, '-6 days', 'weekday 1')"
// A row is done once any of attendance, grade or note is filled in, or it is skipped.
const COMPLETE =
  'skip = 1 OR coalesce(days_present, days_absent, days_late, grade, anecdotal) IS NOT NULL'

// A report can't change once any of it (the email or a text) has gone out.
const LOCKED = `reports.sent_at IS NOT NULL OR EXISTS (SELECT 1 FROM deliveries d
  WHERE d.batch_id = reports.batch_id AND d.student_id = reports.student_id)`

// Idempotent: re-running for the same week only adds students who became active since.
export const createBatch = async (db: D1Database, date: string) => {
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO batches (week_of) VALUES (${MONDAY})`).bind(date),
    db
      .prepare(
        `INSERT OR IGNORE INTO reports (batch_id, student_id)
         SELECT b.id, s.id FROM batches b, students s
         JOIN groups g ON g.id = s.group_id AND g.active = 1
         WHERE b.week_of = ${MONDAY} AND s.active = 1`,
      )
      .bind(date),
  ])
  const row = await db
    .prepare(`SELECT id FROM batches WHERE week_of = ${MONDAY}`)
    .bind(date)
    .first<{ id: number }>()
  return row!.id
}

export const getBatch = (db: D1Database, id: number) =>
  db.prepare('SELECT * FROM batches WHERE id = ?').bind(id).first<Batch>()

export const listReports = async (db: D1Database, batchId: number) =>
  (
    await db
      .prepare(
        `SELECT reports.*, s.first_name, s.last_name, s.group_id, g.name AS group_name,
           (${COMPLETE}) AS complete, (${LOCKED}) AS locked
         FROM reports
         JOIN students s ON s.id = reports.student_id
         JOIN groups g ON g.id = s.group_id
         WHERE reports.batch_id = ?
         ORDER BY g.name, s.last_name, s.first_name`,
      )
      .bind(batchId)
      .all<ReportRow>()
  ).results

export const batchProgress = async (db: D1Database, batchId: number) =>
  (await db
    .prepare(
      `SELECT count(*) AS total, coalesce(sum(${COMPLETE}), 0) AS complete
       FROM reports WHERE batch_id = ?`,
    )
    .bind(batchId)
    .first<{ total: number; complete: number }>())!

// Sent rows are locked so history matches what parents received.
export const saveReport = async (
  db: D1Database,
  batchId: number,
  studentId: number,
  r: ReportInput,
) =>
  (
    await db
      .prepare(
        `UPDATE reports SET days_present = ?, days_absent = ?, days_late = ?, grade = ?,
           anecdotal = ?, skip = ?
         WHERE batch_id = ? AND student_id = ? AND NOT (${LOCKED})`,
      )
      .bind(
        r.days_present,
        r.days_absent,
        r.days_late,
        r.grade,
        r.anecdotal,
        r.skip,
        batchId,
        studentId,
      )
      .run()
  ).meta.changes > 0

export const listGroupNotes = async (db: D1Database, batchId: number) =>
  (
    await db
      .prepare('SELECT group_id, note FROM group_notes WHERE batch_id = ?')
      .bind(batchId)
      .all<{ group_id: number; note: string | null }>()
  ).results

export const saveGroupNote = async (
  db: D1Database,
  batchId: number,
  groupId: number,
  note: string | null,
) =>
  (
    await db
      .prepare(
        `INSERT INTO group_notes (batch_id, group_id, note)
         SELECT ?1, ?2, ?3
         WHERE EXISTS (SELECT 1 FROM batches WHERE id = ?1)
           AND EXISTS (SELECT 1 FROM groups WHERE id = ?2)
         ON CONFLICT (batch_id, group_id) DO UPDATE SET note = excluded.note`,
      )
      .bind(batchId, groupId, note)
      .run()
  ).meta.changes > 0

export const listBatchParents = async (db: D1Database, batchId: number) =>
  (
    await db
      .prepare(
        `SELECT p.student_id, p.name, p.email, p.phone FROM parents p
         JOIN reports r ON r.student_id = p.student_id
         WHERE r.batch_id = ? ORDER BY p.id`,
      )
      .bind(batchId)
      .all<Parent & { student_id: number }>()
  ).results

export const listDelivered = async (db: D1Database, batchId: number, studentId: number) =>
  (
    await db
      .prepare('SELECT recipient FROM deliveries WHERE batch_id = ? AND student_id = ?')
      .bind(batchId, studentId)
      .all<{ recipient: string }>()
  ).results.map((d) => d.recipient)

export const markDelivered = (
  db: D1Database,
  batchId: number,
  studentId: number,
  recipient: string,
) =>
  db
    .prepare('INSERT OR IGNORE INTO deliveries (batch_id, student_id, recipient) VALUES (?, ?, ?)')
    .bind(batchId, studentId, recipient)
    .run()

export const markSent = (db: D1Database, batchId: number, studentId: number) =>
  db
    .prepare(
      `UPDATE reports SET sent_at = datetime('now'), send_error = NULL
       WHERE batch_id = ? AND student_id = ?`,
    )
    .bind(batchId, studentId)
    .run()

export const markError = (db: D1Database, batchId: number, studentId: number, error: string) =>
  db
    .prepare('UPDATE reports SET send_error = ? WHERE batch_id = ? AND student_id = ?')
    .bind(error, batchId, studentId)
    .run()

// Queues every unsent, non-skipped report in the week for the background sender (sendNext).
export const queueBatch = (db: D1Database, batchId: number) =>
  db
    .prepare(
      `UPDATE reports SET queued_at = datetime('now')
       WHERE batch_id = ? AND skip = 0 AND sent_at IS NULL AND queued_at IS NULL`,
    )
    .bind(batchId)
    .run()

export const unqueueBatch = (db: D1Database, batchId: number) =>
  db.prepare('UPDATE reports SET queued_at = NULL WHERE batch_id = ?').bind(batchId).run()

// Takes the week's next queued report off the queue in one statement, so two senders can't both
// claim it. A crash after this leaves the report unsent, never sent twice.
export const claimNext = (db: D1Database, batchId: number) =>
  db
    .prepare(
      `UPDATE reports SET queued_at = NULL WHERE rowid = (
         SELECT rowid FROM reports WHERE batch_id = ?1 AND queued_at IS NOT NULL
         ORDER BY student_id LIMIT 1)
       RETURNING student_id`,
    )
    .bind(batchId)
    .first<{ student_id: number }>()

// The batch is sent once no non-skipped report is left unsent.
export const finishBatch = (db: D1Database, batchId: number) =>
  db
    .prepare(
      `UPDATE batches SET status = 'sent', sent_at = datetime('now')
       WHERE id = ?1 AND status != 'sent' AND NOT EXISTS (
         SELECT 1 FROM reports WHERE batch_id = ?1 AND skip = 0 AND sent_at IS NULL)`,
    )
    .bind(batchId)
    .run()

export const listBatches = async (db: D1Database) =>
  (
    await db
      .prepare(
        `SELECT b.*, count(r.student_id) AS total, count(r.sent_at) AS sent,
           count(r.queued_at) AS queued, coalesce(sum(r.skip), 0) AS skipped
         FROM batches b LEFT JOIN reports r ON r.batch_id = b.id
         GROUP BY b.id ORDER BY b.week_of DESC`,
      )
      .all<Batch & { total: number; sent: number; queued: number; skipped: number }>()
  ).results

export const studentHistory = async (db: D1Database, studentId: number) =>
  (
    await db
      .prepare(
        `SELECT r.*, b.week_of FROM reports r JOIN batches b ON b.id = r.batch_id
         WHERE r.student_id = ? ORDER BY b.week_of DESC`,
      )
      .bind(studentId)
      .all<
        Omit<
          ReportRow,
          'first_name' | 'last_name' | 'group_id' | 'group_name' | 'complete' | 'locked'
        > & {
          batch_id: number
          week_of: string
        }
      >()
  ).results
