jest.mock('@forge/kvs', () => require('./mocks/kvs'));
jest.mock('@forge/resolver', () => require('./mocks/resolver'));
jest.mock('../src/backend/confluence', () => ({ userCan: jest.fn() }));

const kvsMock = require('./mocks/kvs');
const { definitions } = require('./mocks/resolver');
const { userCan } = require('../src/backend/confluence');
const { putGrade, getGrade } = require('../src/backend/grades');
require('../src/backend/resolver');

const ASSIGNMENT = '100';
const ctx = (overrides = {}) => ({ accountId: 'teacher-1', extension: { content: { id: ASSIGNMENT } }, ...overrides });
const call = (name, payload, context = ctx()) => definitions[name]({ payload, context });

beforeEach(async () => {
  kvsMock.__reset();
  userCan.mockResolvedValue(true);
  await putGrade({ assignmentPageId: ASSIGNMENT, submissionPageId: '201', studentName: 'Bence', aiScore: 3, finalScore: 3, maxScore: 10, status: 'suggested' });
  await putGrade({ assignmentPageId: ASSIGNMENT, submissionPageId: '202', studentName: 'Anna', aiScore: 9, finalScore: 9, maxScore: 10, status: 'needs-review' });
});

describe('getGrades', () => {
  test('returns no grades when there is no content id', async () => {
    await expect(call('getGrades', {}, { accountId: 'teacher-1' })).resolves.toEqual({ grades: [] });
    await expect(call('getGrades', {}, { accountId: 'teacher-1', extension: {} })).resolves.toEqual({ grades: [] });
    expect(userCan).not.toHaveBeenCalled();
  });

  test('returns sorted grades for teachers', async () => {
    const res = await call('getGrades', {});
    expect(res.assignmentId).toBe(ASSIGNMENT);
    expect(res.grades.map((g) => g.studentName)).toEqual(['Anna', 'Bence']);
    expect(userCan).toHaveBeenCalledWith('teacher-1', ASSIGNMENT, 'update');
  });

  test('hides grades from people who cannot edit the page', async () => {
    userCan.mockResolvedValue(false);
    const res = await call('getGrades', {}, ctx({ accountId: 'student' }));
    expect(res).toMatchObject({ forbidden: true, grades: [] });
  });
});

describe('approveGrade', () => {
  test('approves and records who approved', async () => {
    const res = await call('approveGrade', { submissionPageId: '201' });
    expect(res).toMatchObject({ status: 'approved', approvedBy: 'teacher-1' });
  });

  test('rejects non-teachers', async () => {
    userCan.mockResolvedValue(false);
    await expect(call('approveGrade', { submissionPageId: '201' })).rejects.toThrow(/Only people who can edit/);
    expect((await getGrade(ASSIGNMENT, '201')).status).toBe('suggested');
  });

  test('throws for a missing grade', async () => {
    await expect(call('approveGrade', { submissionPageId: '999' })).rejects.toThrow('Grade not found');
  });
});

describe('overrideScore', () => {
  test('sets the final score, keeps the AI score and approves', async () => {
    const res = await call('overrideScore', { submissionPageId: '201', score: '6.5' });
    expect(res).toMatchObject({ finalScore: 6.5, aiScore: 3, overridden: true, status: 'approved' });
  });

  test.each([[-1], ['-0.5'], ['abc'], [''], ['   '], [null], [undefined], [NaN], [Infinity]])(
    'rejects invalid score %p',
    async (score) => {
      await expect(call('overrideScore', { submissionPageId: '201', score })).rejects.toThrow(/non-negative number/);
      expect((await getGrade(ASSIGNMENT, '201')).finalScore).toBe(3);
    }
  );

  test('accepts 0', async () => {
    await expect(call('overrideScore', { submissionPageId: '201', score: 0 })).resolves.toMatchObject({ finalScore: 0 });
  });

  test('rejects a score above the maximum', async () => {
    await expect(call('overrideScore', { submissionPageId: '201', score: 11 })).rejects.toThrow(/more than 10/);
  });

  test('rejects a non-numeric submission id', async () => {
    await expect(call('overrideScore', { submissionPageId: '../x', score: 1 })).rejects.toThrow(/numeric/);
  });

  test('rejects non-teachers', async () => {
    userCan.mockResolvedValue(false);
    await expect(call('overrideScore', { submissionPageId: '201', score: 10 })).rejects.toThrow(/Only people who can edit/);
  });
});
