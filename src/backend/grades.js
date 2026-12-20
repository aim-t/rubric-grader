import { kvs, WhereConditions } from '@forge/kvs';

const key = (assignmentId, submissionId) => `grade:${assignmentId}:${submissionId}`;

export async function putGrade(grade) {
  await kvs.set(key(grade.assignmentPageId, grade.submissionPageId), grade);
  return grade;
}

export async function getGrade(assignmentId, submissionId) {
  return kvs.get(key(assignmentId, submissionId));
}

export async function listGrades(assignmentId) {
  const grades = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(`grade:${assignmentId}:`)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    grades.push(...(page.results || []).map((r) => r.value).filter(Boolean));
    cursor = page.nextCursor;
  } while (cursor);
  return grades.sort((a, b) => String(a.studentName ?? '').localeCompare(String(b.studentName ?? '')));
}

export async function updateGrade(assignmentId, submissionId, changes) {
  const existing = await getGrade(assignmentId, submissionId);
  if (!existing) throw new Error('Grade not found');
  const updated = { ...existing, ...changes, updatedAt: new Date().toISOString() };
  await kvs.set(key(assignmentId, submissionId), updated);
  return updated;
}
