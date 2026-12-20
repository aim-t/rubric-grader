jest.mock('@forge/kvs', () => require('./mocks/kvs'));

const kvsMock = require('./mocks/kvs');
const { putGrade, getGrade, listGrades, updateGrade } = require('../src/backend/grades');

beforeEach(() => kvsMock.__reset());

describe('grades', () => {
  test('putGrade and getGrade round-trip by assignment and submission', async () => {
    await putGrade({ assignmentPageId: '1', submissionPageId: '2', studentName: 'Anna' });
    await expect(getGrade('1', '2')).resolves.toMatchObject({ studentName: 'Anna' });
    await expect(getGrade('1', '3')).resolves.toBeUndefined();
  });

  test('listGrades pages through every result and sorts by student name', async () => {
    const names = [];
    for (let i = 0; i < 250; i++) names.push(`Student ${String(249 - i).padStart(3, '0')}`);
    for (const [i, name] of names.entries()) {
      await putGrade({ assignmentPageId: '1', submissionPageId: String(1000 + i), studentName: name });
    }
    await putGrade({ assignmentPageId: '2', submissionPageId: '5', studentName: 'Other assignment' });

    const grades = await listGrades('1');

    expect(grades).toHaveLength(250);
    expect(grades[0].studentName).toBe('Student 000');
    expect(grades[249].studentName).toBe('Student 249');
    expect(grades.some((g) => g.studentName === 'Other assignment')).toBe(false);
    expect(kvsMock.__queries).toHaveLength(3);
    expect(kvsMock.__queries.map((q) => q.cursor)).toEqual([undefined, '100', '200']);
    expect(kvsMock.__queries.every((q) => q.prefix === 'grade:1:' && q.limit === 100)).toBe(true);
  });

  test('listGrades does not confuse assignment 1 with assignment 10', async () => {
    await putGrade({ assignmentPageId: '1', submissionPageId: '2', studentName: 'A' });
    await putGrade({ assignmentPageId: '10', submissionPageId: '2', studentName: 'B' });
    await expect(listGrades('1')).resolves.toHaveLength(1);
  });

  test('listGrades tolerates grades without a student name', async () => {
    await putGrade({ assignmentPageId: '1', submissionPageId: '2', studentName: 'Zed' });
    await putGrade({ assignmentPageId: '1', submissionPageId: '3' });
    const grades = await listGrades('1');
    expect(grades.map((g) => g.studentName)).toEqual([undefined, 'Zed']);
  });

  test('updateGrade merges changes and stamps updatedAt', async () => {
    await putGrade({ assignmentPageId: '1', submissionPageId: '2', status: 'suggested', finalScore: 5 });
    const updated = await updateGrade('1', '2', { status: 'approved' });
    expect(updated).toMatchObject({ status: 'approved', finalScore: 5 });
    expect(updated.updatedAt).toEqual(expect.any(String));
    await expect(getGrade('1', '2')).resolves.toMatchObject({ status: 'approved' });
  });

  test('updateGrade on a missing grade throws', async () => {
    await expect(updateGrade('1', '404', { status: 'approved' })).rejects.toThrow('Grade not found');
  });
});
