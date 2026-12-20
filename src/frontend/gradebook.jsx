import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const confidenceLozenge = {
  high: <Lozenge appearance="success">High</Lozenge>,
  medium: <Lozenge appearance="moved">Medium</Lozenge>,
  low: <Lozenge appearance="removed">Low</Lozenge>,
};

const statusLozenge = {
  approved: <Lozenge appearance="success" isBold>Approved</Lozenge>,
  suggested: <Lozenge appearance="inprogress">Suggested</Lozenge>,
  'needs-review': <Lozenge appearance="removed" isBold>Needs review</Lozenge>,
};

const App = () => {
  const [grades, setGrades] = useState(null);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(null);
  // The override field is uncontrolled: a controlled value round-trips through the
  // Forge bridge and can drop keystrokes when typing fast. Remount it to clear it.
  const [overrides, setOverrides] = useState({});
  const [fieldVersion, setFieldVersion] = useState(0);
  const [notice, setNotice] = useState(null);
  const [forbidden, setForbidden] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setError(null);
    setActionError(null);
    try {
      const res = await invoke('getGrades');
      setForbidden(res.forbidden ? res.message : null);
      setGrades(res.grades || []);
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  useEffect(() => { load(); }, []);

  const replace = (updated) =>
    setGrades((gs) => gs.map((g) => (g.submissionPageId === updated.submissionPageId ? updated : g)));

  const run = async (fn) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setActionError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const approve = (submissionPageId) =>
    run(async () => replace(await invoke('approveGrade', { submissionPageId })));

  const override = (submissionPageId) =>
    run(async () => {
      const score = overrides[submissionPageId];
      if (score === undefined || score === '') throw new Error('Enter a score first.');
      const updated = await invoke('overrideScore', { submissionPageId, score });
      replace(updated);
      setOverrides((o) => ({ ...o, [submissionPageId]: '' }));
      setFieldVersion((v) => v + 1);
      setNotice(`Saved ${updated.finalScore}/${updated.maxScore} for ${updated.studentName}.`);
    });

  const refreshButton = <Button appearance="subtle" onClick={load}>Refresh</Button>;

  if (error) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Could not load grades"><Text>{error}</Text></SectionMessage>
        {refreshButton}
      </Stack>
    );
  }
  if (!grades) return <Spinner label="Loading grades" />;

  if (forbidden) {
    return (
      <SectionMessage appearance="information" title="Gradebook">
        <Text>{forbidden}</Text>
      </SectionMessage>
    );
  }

  if (grades.length === 0) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="information" title="No grades yet">
          <Text>Open Rovo Chat, choose the Rubric Grader agent and ask it to grade all submissions for this assignment. Suggested grades will appear here for your review.</Text>
        </SectionMessage>
        {refreshButton}
      </Stack>
    );
  }

  const approvedCount = grades.filter((g) => g.status === 'approved').length;
  const reviewCount = grades.filter((g) => g.status === 'needs-review').length;
  const avg = grades.reduce((s, g) => s + (g.maxScore ? g.finalScore / g.maxScore : 0), 0) / grades.length;

  const head = {
    cells: [
      { key: 'student', content: 'Student', isSortable: true },
      { key: 'score', content: 'Score', isSortable: true },
      { key: 'confidence', content: 'AI confidence' },
      { key: 'status', content: 'Status' },
      { key: 'actions', content: '' },
    ],
  };

  const rows = grades.map((g) => ({
    key: g.submissionPageId,
    cells: [
      { key: g.studentName, content: g.studentName },
      { key: g.finalScore, content: g.overridden ? `${g.finalScore}/${g.maxScore} (AI: ${g.aiScore})` : `${g.finalScore}/${g.maxScore}` },
      { key: `c-${g.submissionPageId}`, content: confidenceLozenge[g.confidence] },
      { key: `s-${g.submissionPageId}`, content: statusLozenge[g.status] },
      {
        key: `a-${g.submissionPageId}`,
        content: (
          <Inline space="space.100">
            <Button appearance="subtle" onClick={() => setExpanded(expanded === g.submissionPageId ? null : g.submissionPageId)}>
              {expanded === g.submissionPageId ? 'Hide' : 'Details'}
            </Button>
            {g.status !== 'approved' && (
              <Button appearance="primary" isDisabled={busy} onClick={() => approve(g.submissionPageId)}>Approve</Button>
            )}
          </Inline>
        ),
      },
    ],
  }));

  const selected = grades.find((g) => g.submissionPageId === expanded);

  return (
    <Stack space="space.200">
      <Heading as="h3">Gradebook</Heading>
      <Inline space="space.300">
        <Text>{grades.length} graded</Text>
        <Text>{approvedCount} approved</Text>
        <Text>{reviewCount} need review</Text>
        <Text>Average {Math.round(avg * 100)}%</Text>
      </Inline>
      {actionError && (
        <SectionMessage appearance="error" title="Action failed"><Text>{actionError}</Text></SectionMessage>
      )}
      {notice && (
        <SectionMessage appearance="success"><Text>{notice}</Text></SectionMessage>
      )}
      <DynamicTable head={head} rows={rows} />
      {selected && (
        <Box padding="space.200" backgroundColor="color.background.neutral">
          <Stack space="space.150">
            <Heading as="h4">{selected.studentName}</Heading>
            {(selected.criteria || []).map((c) => (
              <Text key={c.criterion}>{`${c.criterion} ${c.points}/${c.max}: ${c.justification}`}</Text>
            ))}
            <Text>{`Feedback: ${selected.feedback}`}</Text>
            <Inline space="space.100" alignBlock="center">
              <Textfield
                type="number"
                placeholder={`Override score (max ${selected.maxScore})`}
                key={`${selected.submissionPageId}-${fieldVersion}`}
                onChange={(e) => setOverrides((o) => ({ ...o, [selected.submissionPageId]: e.target.value }))}
              />
              <Button isDisabled={busy} onClick={() => override(selected.submissionPageId)}>Save override</Button>
            </Inline>
          </Stack>
        </Box>
      )}
      {refreshButton}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
