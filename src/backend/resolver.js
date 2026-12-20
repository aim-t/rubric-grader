import Resolver from '@forge/resolver';
import { listGrades, getGrade, updateGrade } from './grades';
import { userCan } from './confluence';
import { accountIdFrom } from './actions';

const resolver = new Resolver();

// The macro sits on the assignment page, so its content ID is the assignment ID.
const assignmentIdFrom = (context) => String(context?.extension?.content?.id || '');

// Grades are private to teachers: only people who can edit the assignment page
// may see or change them. Students who can only view the page see nothing.
async function requireTeacher(context) {
  const assignmentId = assignmentIdFrom(context);
  if (!assignmentId) throw new Error('The Gradebook must be placed on an assignment page.');
  if (!(await userCan(accountIdFrom(context), assignmentId, 'update'))) {
    const err = new Error('Only people who can edit this assignment page can see the gradebook.');
    err.forbidden = true;
    throw err;
  }
  return assignmentId;
}

function submissionIdFrom(payload) {
  const id = String(payload?.submissionPageId ?? '').trim();
  if (!/^\d+$/.test(id)) throw new Error('submissionPageId must be numeric');
  return id;
}

resolver.define('getGrades', async ({ context }) => {
  if (!assignmentIdFrom(context)) return { grades: [] };
  try {
    const assignmentId = await requireTeacher(context);
    return { assignmentId, grades: await listGrades(assignmentId) };
  } catch (e) {
    if (e.forbidden) return { forbidden: true, grades: [], message: e.message };
    throw e;
  }
});

resolver.define('approveGrade', async ({ payload, context }) => {
  const assignmentId = await requireTeacher(context);
  return updateGrade(assignmentId, submissionIdFrom(payload), {
    status: 'approved',
    approvedBy: accountIdFrom(context),
  });
});

resolver.define('overrideScore', async ({ payload, context }) => {
  const assignmentId = await requireTeacher(context);
  const submissionPageId = submissionIdFrom(payload);
  const raw = payload?.score;
  // Number(null), Number('') and Number(false) are all 0, so only accept real numbers and numeric strings.
  const score =
    typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(score) || score < 0) throw new Error('Score must be a non-negative number');
  const existing = await getGrade(assignmentId, submissionPageId);
  if (!existing) throw new Error('Grade not found');
  if (score > Number(existing.maxScore)) throw new Error(`Score cannot be more than ${existing.maxScore}`);
  return updateGrade(assignmentId, submissionPageId, {
    finalScore: score,
    status: 'approved',
    overridden: true,
    approvedBy: accountIdFrom(context),
  });
});

export const handler = resolver.getDefinitions();
