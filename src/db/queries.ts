export type Group = { id: number; name: string; active: number }
export type Student = {
  id: number
  group_id: number
  first_name: string
  last_name: string
  active: number
}
export type StudentRow = Student & { group_name: string; emails: string | null }
export type Parent = { name: string | null; email: string }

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
        `SELECT s.*, g.name AS group_name, group_concat(p.email, ', ') AS emails
         FROM students s
         JOIN groups g ON g.id = s.group_id
         LEFT JOIN parents p ON p.student_id = s.id
         GROUP BY s.id
         ORDER BY g.name, s.active DESC, s.last_name, s.first_name`,
      )
      .all<StudentRow>()
  ).results

export const getStudent = (db: D1Database, id: number) =>
  db.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<Student>()

export const getParents = async (db: D1Database, studentId: number) =>
  (
    await db
      .prepare('SELECT name, email FROM parents WHERE student_id = ? ORDER BY id')
      .bind(studentId)
      .all<Parent>()
  ).results

type StudentInput = Omit<Student, 'id' | 'active'> & { parents: Parent[] }

// One batch = one transaction, so a student never ends up without their parents.
// The parent rows find the new student with max(id): safe inside the transaction.
export const createStudent = (db: D1Database, s: StudentInput) =>
  db.batch([
    db
      .prepare('INSERT INTO students (group_id, first_name, last_name) VALUES (?, ?, ?)')
      .bind(s.group_id, s.first_name, s.last_name),
    ...s.parents.map((p) =>
      db
        .prepare('INSERT INTO parents (student_id, name, email) SELECT max(id), ?, ? FROM students')
        .bind(p.name, p.email),
    ),
  ])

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
        .prepare('INSERT INTO parents (student_id, name, email) VALUES (?, ?, ?)')
        .bind(id, p.name, p.email),
    ),
  ])
