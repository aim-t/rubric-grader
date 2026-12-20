import { getPage, getChildPages, addFooterComment, userCan } from './confluence';
import { putGrade, getGrade } from './grades';

const CONFIDENCE = ['high', 'medium', 'low'];
const MAX_TEXT = 20000;
const MAX_JUSTIFICATION = 2000;
const MAX_FEEDBACK = 4000;

// The LLM supplies inputs, which can be wrong. Fall back to the page the user is viewing.
export function resolvePageId(value, payload) {
  const id = String(value ?? '').trim();
  if (/^\d+$/.test(id)) return id;
  const fromContext = payload?.context?.confluence?.contentId;
  if (fromContext && /^\d+$/.test(String(fromContext))) return String(fromContext);
  throw new Error(`"${value}" is not a valid Confluence page ID and no page is open.`);
}

export function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const toNumber = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);

// UI resolvers put the caller in context.accountId, Rovo actions in context.principal.accountId.
export const accountIdFrom = (context) => context?.accountId || context?.principal?.accountId || null;

// The app reads Confluence as itself, so check the calling user's own permissions.
// The accountId comes from the Forge context, which the LLM cannot change.
async function requirePermission(context, pageId, operation) {
  if (!(await userCan(accountIdFrom(context), pageId, operation))) {
    const verb = operation === 'update' ? 'edit' : 'view';
    throw new Error(`You need permission to ${verb} page ${pageId} to do this.`);
  }
}

// A submission must be a direct child of the assignment page.
async function requireSubmissionOf(assignmentPageId, submissionPageId) {
  const page = await getPage(submissionPageId);
  if (page.parentId !== assignmentPageId) {
    throw new Error(`Page ${submissionPageId} is not a submission (child page) of assignment ${assignmentPageId}.`);
  }
  return page;
}

export function normaliseCriteria(raw) {
  let criteria;
  try {
    criteria = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
  } catch {
    criteria = [];
  }
  if (!Array.isArray(criteria)) return [];
  return criteria
    .filter((c) => c && typeof c === 'object')
    .map((c) => {
      const max = Math.max(toNumber(c.max), 0);
      return {
        criterion: String(c.criterion ?? '').slice(0, 200),
        points: clamp(toNumber(c.points), 0, max),
        max,
        justification: String(c.justification ?? '').slice(0, MAX_JUSTIFICATION),
      };
    });
}

export async function fetchPage(payload, context) {
  try {
    const pageId = resolvePageId(payload.pageId, payload);
    await requirePermission(context, pageId, 'read');
    const page = await getPage(pageId);
    return { ...page, text: page.text.slice(0, MAX_TEXT) };
  } catch (e) {
    console.error(e);
    return { error: e.message };
  }
}

export async function listSubmissions(payload, context) {
  try {
    const assignmentId = resolvePageId(payload.assignmentPageId, payload);
    await requirePermission(context, assignmentId, 'read');
    const submissions = await getChildPages(assignmentId);
    if (submissions.length === 0) {
      return {
        assignmentPageId: assignmentId,
        submissions: [],
        message: 'No child pages found. Each student submission should be a child page of the assignment page.',
      };
    }
    return { assignmentPageId: assignmentId, count: submissions.length, submissions };
  } catch (e) {
    console.error(e);
    return { error: e.message };
  }
}

export async function saveGrade(payload, context) {
  try {
    const assignmentPageId = resolvePageId(payload.assignmentPageId, payload);
    const submissionPageId = String(payload.submissionPageId ?? '').trim();
    if (!/^\d+$/.test(submissionPageId)) throw new Error('submissionPageId must be numeric');

    // Only teachers (people who can edit the assignment page) may save grades.
    await requirePermission(context, assignmentPageId, 'update');
    const submission = await requireSubmissionOf(assignmentPageId, submissionPageId);

    const existing = await getGrade(assignmentPageId, submissionPageId);
    if (existing?.status === 'approved') {
      return {
        saved: false,
        studentName: existing.studentName,
        error: 'This grade was already approved by the teacher and was not changed.',
      };
    }

    const criteria = normaliseCriteria(payload.criterionScores);
    // Recompute totals server side. Only fall back to the LLM totals when no criteria were given.
    let max;
    let total;
    if (criteria.length) {
      max = criteria.reduce((s, c) => s + c.max, 0);
      total = criteria.reduce((s, c) => s + c.points, 0);
    } else {
      max = Math.max(toNumber(payload.maxScore), 0);
      total = clamp(toNumber(payload.totalScore), 0, max);
    }
    const conf = String(payload.confidence ?? '').trim().toLowerCase();
    const confidence = CONFIDENCE.includes(conf) ? conf : 'low';

    const grade = await putGrade({
      assignmentPageId,
      submissionPageId,
      studentName: String(payload.studentName || submission.title || submissionPageId).trim().slice(0, 200),
      aiScore: total,
      finalScore: total,
      maxScore: max,
      criteria,
      confidence,
      feedback: String(payload.feedback ?? '').slice(0, MAX_FEEDBACK),
      status: confidence === 'low' ? 'needs-review' : 'suggested',
      gradedBy: accountIdFrom(context),
      createdAt: new Date().toISOString(),
    });
    return {
      saved: true,
      studentName: grade.studentName,
      score: `${grade.aiScore}/${grade.maxScore}`,
      confidence: grade.confidence,
      status: grade.status,
    };
  } catch (e) {
    console.error(e);
    return { saved: false, error: e.message };
  }
}

export function feedbackHtml(grade) {
  const rows = (grade.criteria || [])
    .map(
      (c) =>
        `<li><strong>${escapeHtml(c.criterion)}</strong>: ${toNumber(c.points)}/${toNumber(c.max)}. ${escapeHtml(c.justification)}</li>`
    )
    .join('');
  const approved = grade.status === 'approved';
  return (
    `<p><strong>Score: ${toNumber(grade.finalScore)}/${toNumber(grade.maxScore)}</strong>` +
    `${approved ? ' (approved by your teacher)' : ' (provisional, pending teacher review)'}</p>` +
    `<p>${escapeHtml(grade.feedback)}</p>` +
    (rows ? `<ul>${rows}</ul>` : '') +
    `<p><em>Generated with Rubric Grader.</em></p>`
  );
}

export async function postFeedback(payload, context) {
  try {
    const assignmentPageId = resolvePageId(payload.assignmentPageId, payload);
    const submissionPageId = String(payload.submissionPageId ?? '').trim();
    if (!/^\d+$/.test(submissionPageId)) throw new Error('submissionPageId must be numeric');

    await requirePermission(context, assignmentPageId, 'update');
    const grade = await getGrade(assignmentPageId, submissionPageId);
    if (!grade) return { posted: false, error: 'No saved grade for this submission. Grade it first.' };

    await addFooterComment(submissionPageId, feedbackHtml(grade));
    return { posted: true, studentName: grade.studentName, approved: grade.status === 'approved' };
  } catch (e) {
    console.error(e);
    return { posted: false, error: e.message };
  }
}
