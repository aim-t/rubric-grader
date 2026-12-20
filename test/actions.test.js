jest.mock('@forge/kvs', () => require('./mocks/kvs'));
jest.mock('../src/backend/confluence', () => ({
  getPage: jest.fn(),
  getChildPages: jest.fn(),
  addFooterComment: jest.fn(),
  userCan: jest.fn(),
}));

const kvsMock = require('./mocks/kvs');
const confluence = require('../src/backend/confluence');
const {
  resolvePageId,
  escapeHtml,
  accountIdFrom,
  fetchPage,
  listSubmissions,
  saveGrade,
  postFeedback,
} = require('../src/backend/actions');
const { getGrade, putGrade } = require('../src/backend/grades');

const ASSIGNMENT = '100';
const TEACHER = { accountId: 'teacher-1' };

const criteria = (list) => JSON.stringify(list);
const basePayload = (overrides = {}) => ({
  assignmentPageId: ASSIGNMENT,
  submissionPageId: '201',
  studentName: 'Anna Kovacs',
  totalScore: 9,
  maxScore: 10,
  criterionScores: criteria([
    { criterion: 'Method', points: 4, max: 4, justification: 'Correct formula' },
    { criterion: 'Result', points: 5, max: 6, justification: 'Close' },
  ]),
  confidence: 'high',
  feedback: 'Good work.',
  ...overrides,
});

beforeEach(() => {
  kvsMock.__reset();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  confluence.userCan.mockResolvedValue(true);
  confluence.getPage.mockImplementation(async (id) => ({ id, title: `Page ${id}`, parentId: ASSIGNMENT, text: 'body' }));
  confluence.getChildPages.mockResolvedValue([]);
  confluence.addFooterComment.mockResolvedValue({ id: 'c1' });
});

describe('resolvePageId', () => {
  test('accepts a numeric id, trimming whitespace', () => {
    expect(resolvePageId(' 12345 ', {})).toBe('12345');
    expect(resolvePageId(12345, {})).toBe('12345');
  });

  test('falls back to the page the user is viewing for a junk id', () => {
    const payload = { context: { confluence: { contentId: '777' } } };
    expect(resolvePageId('Assignment 3', payload)).toBe('777');
    expect(resolvePageId(undefined, payload)).toBe('777');
  });

  test('throws for a junk id when no page is open', () => {
    expect(() => resolvePageId('this page', {})).toThrow(/not a valid Confluence page ID/);
    expect(() => resolvePageId('', undefined)).toThrow();
  });
});

describe('accountIdFrom', () => {
  test('reads the caller from Rovo action context (principal) and resolver context', () => {
    expect(accountIdFrom({ principal: { accountId: 'rovo-user' } })).toBe('rovo-user');
    expect(accountIdFrom({ accountId: 'ui-user' })).toBe('ui-user');
    expect(accountIdFrom({})).toBeNull();
    expect(accountIdFrom(undefined)).toBeNull();
  });
});

describe('escapeHtml', () => {
  test('escapes all HTML-significant characters', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;'
    );
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('fetchPage', () => {
  test('returns the page and truncates long text', async () => {
    confluence.getPage.mockResolvedValueOnce({ id: '5', title: 'T', text: 'x'.repeat(30000) });
    const res = await fetchPage({ pageId: '5' }, TEACHER);
    expect(res.text).toHaveLength(20000);
    expect(confluence.userCan).toHaveBeenCalledWith('teacher-1', '5', 'read');
  });

  test('refuses pages the calling user cannot view', async () => {
    confluence.userCan.mockResolvedValueOnce(false);
    const res = await fetchPage({ pageId: '5' }, { accountId: 'student' });
    expect(res.error).toMatch(/permission to view page 5/);
    expect(confluence.getPage).not.toHaveBeenCalled();
  });
});

describe('listSubmissions', () => {
  test('lists child pages of the assignment', async () => {
    confluence.getChildPages.mockResolvedValueOnce([{ id: '201', title: 'Anna' }]);
    const res = await listSubmissions({ assignmentPageId: 'junk', context: { confluence: { contentId: ASSIGNMENT } } }, TEACHER);
    expect(res).toEqual({ assignmentPageId: ASSIGNMENT, count: 1, submissions: [{ id: '201', title: 'Anna' }] });
  });

  test('explains the expected structure when there are no children', async () => {
    const res = await listSubmissions({ assignmentPageId: ASSIGNMENT }, TEACHER);
    expect(res.submissions).toEqual([]);
    expect(res.message).toMatch(/child page/);
  });
});

describe('saveGrade', () => {
  test('saves a grade with totals computed from criteria', async () => {
    const res = await saveGrade(basePayload(), TEACHER);
    expect(res).toEqual({ saved: true, studentName: 'Anna Kovacs', score: '9/10', confidence: 'high', status: 'suggested' });
    const g = await getGrade(ASSIGNMENT, '201');
    expect(g).toMatchObject({ aiScore: 9, finalScore: 9, maxScore: 10, gradedBy: 'teacher-1', status: 'suggested' });
  });

  test('clamps each criterion to its max and to >= 0', async () => {
    const res = await saveGrade(
      basePayload({
        criterionScores: criteria([
          { criterion: 'A', points: 9, max: 4 },
          { criterion: 'B', points: -3, max: 6 },
          { criterion: 'C', points: 'lots', max: 2 },
          { criterion: 'D', points: 2, max: -5 },
        ]),
      }),
      TEACHER
    );
    expect(res.saved).toBe(true);
    const g = await getGrade(ASSIGNMENT, '201');
    expect(g.criteria.map((c) => [c.points, c.max])).toEqual([[4, 4], [0, 6], [0, 2], [0, 0]]);
    expect(g.aiScore).toBe(4);
    expect(g.maxScore).toBe(12);
  });

  test('recomputes totals instead of trusting totalScore and maxScore', async () => {
    await saveGrade(basePayload({ totalScore: 100, maxScore: 5 }), TEACHER);
    const g = await getGrade(ASSIGNMENT, '201');
    expect(g.aiScore).toBe(9);
    expect(g.maxScore).toBe(10);
  });

  test.each([
    ['invalid JSON', '{not json'],
    ['a JSON object', '{"criterion":"A","points":1,"max":2}'],
    ['a JSON number', '42'],
    ['null', null],
  ])('treats %s criterionScores as no criteria and clamps the fallback total', async (_, value) => {
    const res = await saveGrade(basePayload({ criterionScores: value, totalScore: 50, maxScore: 10 }), TEACHER);
    expect(res.saved).toBe(true);
    const g = await getGrade(ASSIGNMENT, '201');
    expect(g.criteria).toEqual([]);
    expect(g.aiScore).toBe(10);
    expect(g.maxScore).toBe(10);
  });

  test('ignores null and non-object entries in the criteria array', async () => {
    await saveGrade(basePayload({ criterionScores: '[null, 3, {"criterion":"A","points":1,"max":2}]' }), TEACHER);
    const g = await getGrade(ASSIGNMENT, '201');
    expect(g.criteria).toHaveLength(1);
    expect(g.aiScore).toBe(1);
  });

  test('a negative fallback total becomes 0', async () => {
    await saveGrade(basePayload({ criterionScores: '[]', totalScore: -4, maxScore: 10 }), TEACHER);
    expect((await getGrade(ASSIGNMENT, '201')).aiScore).toBe(0);
  });

  test.each([['certain'], [''], [undefined], [null]])('unknown confidence %p becomes "low" and needs review', async (conf) => {
    const res = await saveGrade(basePayload({ confidence: conf }), TEACHER);
    expect(res).toMatchObject({ saved: true, confidence: 'low', status: 'needs-review' });
  });

  test('confidence is case-insensitive', async () => {
    const res = await saveGrade(basePayload({ confidence: ' Medium ' }), TEACHER);
    expect(res).toMatchObject({ confidence: 'medium', status: 'suggested' });
  });

  test('low confidence gives status needs-review', async () => {
    const res = await saveGrade(basePayload({ confidence: 'low' }), TEACHER);
    expect(res.status).toBe('needs-review');
  });

  test.each([['abc'], ['12a'], [''], [undefined], [null]])('non-numeric submissionPageId %p returns saved:false', async (id) => {
    const res = await saveGrade(basePayload({ submissionPageId: id }), TEACHER);
    expect(res.saved).toBe(false);
    expect(res.error).toMatch(/numeric/);
    expect(kvsMock.kvs.set).not.toHaveBeenCalled();
  });

  test('checks the Rovo caller from context.principal (real Rovo action shape)', async () => {
    const res = await saveGrade(basePayload(), { principal: { accountId: 'rovo-teacher' }, installContext: 'x' });
    expect(res.saved).toBe(true);
    expect(confluence.userCan).toHaveBeenCalledWith('rovo-teacher', ASSIGNMENT, 'update');
    expect((await getGrade(ASSIGNMENT, '201')).gradedBy).toBe('rovo-teacher');
  });

  test('refuses users who cannot edit the assignment page', async () => {
    confluence.userCan.mockResolvedValue(false);
    const res = await saveGrade(basePayload(), { accountId: 'student' });
    expect(res).toMatchObject({ saved: false });
    expect(res.error).toMatch(/permission to edit/);
    expect(confluence.userCan).toHaveBeenCalledWith('student', ASSIGNMENT, 'update');
    expect(kvsMock.kvs.set).not.toHaveBeenCalled();
  });

  test('refuses pages that are not children of the assignment', async () => {
    confluence.getPage.mockResolvedValueOnce({ id: '999', title: 'Elsewhere', parentId: '5', text: '' });
    const res = await saveGrade(basePayload({ submissionPageId: '999' }), TEACHER);
    expect(res.saved).toBe(false);
    expect(res.error).toMatch(/not a submission/);
  });

  test('does not overwrite a grade the teacher already approved', async () => {
    await putGrade({ assignmentPageId: ASSIGNMENT, submissionPageId: '201', studentName: 'Anna', finalScore: 7, status: 'approved' });
    const res = await saveGrade(basePayload(), TEACHER);
    expect(res.saved).toBe(false);
    expect(res.error).toMatch(/already approved/);
    expect((await getGrade(ASSIGNMENT, '201')).finalScore).toBe(7);
  });

  test('re-grading a suggested grade replaces it', async () => {
    await saveGrade(basePayload(), TEACHER);
    await saveGrade(basePayload({ criterionScores: criteria([{ criterion: 'A', points: 1, max: 10 }]) }), TEACHER);
    expect((await getGrade(ASSIGNMENT, '201')).aiScore).toBe(1);
  });

  test('uses the page title when studentName is missing', async () => {
    const res = await saveGrade(basePayload({ studentName: '' }), TEACHER);
    expect(res.studentName).toBe('Page 201');
  });
});

describe('postFeedback', () => {
  test('returns an error when there is no saved grade', async () => {
    const res = await postFeedback({ assignmentPageId: ASSIGNMENT, submissionPageId: '201' }, TEACHER);
    expect(res).toEqual({ posted: false, error: expect.stringMatching(/No saved grade/) });
    expect(confluence.addFooterComment).not.toHaveBeenCalled();
  });

  test('escapes HTML in justification, feedback and criterion names', async () => {
    await saveGrade(
      basePayload({
        criterionScores: criteria([
          { criterion: '<b>Method</b>', points: 1, max: 2, justification: '<script>alert(1)</script>' },
        ]),
        feedback: 'Nice <img src=x onerror=alert(1)>',
      }),
      TEACHER
    );
    const res = await postFeedback({ assignmentPageId: ASSIGNMENT, submissionPageId: '201' }, TEACHER);
    expect(res.posted).toBe(true);
    const [pageId, html] = confluence.addFooterComment.mock.calls[0];
    expect(pageId).toBe('201');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Method');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  test('provisional wording for a grade that is not approved', async () => {
    await saveGrade(basePayload(), TEACHER);
    await postFeedback({ assignmentPageId: ASSIGNMENT, submissionPageId: '201' }, TEACHER);
    const html = confluence.addFooterComment.mock.calls[0][1];
    expect(html).toContain('Score: 9/10');
    expect(html).toContain('provisional, pending teacher review');
    expect(html).not.toContain('approved by your teacher');
  });

  test('approved wording uses the final (overridden) score', async () => {
    await putGrade({
      assignmentPageId: ASSIGNMENT,
      submissionPageId: '201',
      studentName: 'Anna',
      aiScore: 9,
      finalScore: 8,
      maxScore: 10,
      criteria: [],
      feedback: 'ok',
      status: 'approved',
    });
    const res = await postFeedback({ assignmentPageId: ASSIGNMENT, submissionPageId: '201' }, TEACHER);
    expect(res).toMatchObject({ posted: true, approved: true });
    const html = confluence.addFooterComment.mock.calls[0][1];
    expect(html).toContain('Score: 8/10');
    expect(html).toContain('approved by your teacher');
    expect(html).not.toContain('<ul>');
  });

  test('refuses users who cannot edit the assignment page', async () => {
    await saveGrade(basePayload(), TEACHER);
    confluence.userCan.mockResolvedValue(false);
    const res = await postFeedback({ assignmentPageId: ASSIGNMENT, submissionPageId: '201' }, { accountId: 'student' });
    expect(res.posted).toBe(false);
    expect(confluence.addFooterComment).not.toHaveBeenCalled();
  });

  test('rejects a non-numeric submissionPageId', async () => {
    const res = await postFeedback({ assignmentPageId: ASSIGNMENT, submissionPageId: 'x' }, TEACHER);
    expect(res).toMatchObject({ posted: false, error: expect.stringMatching(/numeric/) });
  });
});
