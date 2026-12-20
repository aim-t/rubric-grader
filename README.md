# Rubric Grader

[![Tests](https://github.com/aim-t/rubric-grader/actions/workflows/test.yml/badge.svg)](https://github.com/aim-t/rubric-grader/actions/workflows/test.yml)

Rubric Grader is an Atlassian Forge app for Confluence. A Rovo agent grades open-ended student answers against the teacher's rubric. It scores every criterion with evidence from the student's own words and gives each grade a confidence level. A Gradebook macro keeps the teacher in control: nothing is final until the teacher approves it.

- **Codegeist 2026 category:** Apps for Specialized Industries (education)
- **Bonus prize:** Best Agents (built on `rovo:agent` and `action` modules)

## Why

Grading open-ended answers takes a long time, and it is hard to stay consistent across a whole class. Rubric Grader does the first pass. It reads the rubric, grades every submission the same way, explains each score, and flags the answers a human should look at. The teacher still makes the final decision.

## Screenshots

**The agent grades the whole class in Rovo Chat and flags what needs a human.**

![Rovo chat grading summary](docs/screenshots/01-rovo-grading-summary.jpg)

**The Gradebook macro on the assignment page shows suggested grades, AI confidence and review status.**

![Gradebook macro](docs/screenshots/02-gradebook.jpg)

**Details shows the evidence for every criterion. This is the student who tried a prompt injection.**

![Grade details](docs/screenshots/03-grade-details.jpg)

**The teacher overrides and approves. Out-of-range scores are rejected.**

![Override and approve](docs/screenshots/04-override-and-approve.jpg)

**Feedback is posted as a comment on the student's page, with the score marked as approved or provisional.**

![Feedback comment](docs/screenshots/05-feedback-comment.jpg)

## How it works

1. A teacher writes an **assignment page** in Confluence with the question and a rubric table.
2. Each student submission is a **child page** of the assignment page, titled with the student's name.
3. In Rovo Chat, the teacher picks the **Rubric Grader** agent and says "Grade all submissions for this assignment".
4. The agent reads the rubric and scores every criterion with quoted evidence. It sets a confidence level and saves a suggested grade for each student.
5. The teacher opens the **Gradebook** macro on the assignment page. There they can review the details, override scores and approve grades.
6. If the teacher asks, the agent posts each student's feedback as a comment on their submission page.

## Architecture

```
            Rovo Chat (teacher)
                   |
                   v
   rovo:agent "Rubric Grader"  (prompt in manifest.yml)
                   |
     +-------------+--------------+---------------+
     |             |              |               |
 fetch-page  list-submissions  save-grade   post-feedback      Rovo actions
     |             |              |               |            (src/backend/actions.js)
     +------+------+              |               |
            |                     v               v
   Confluence REST v2       Forge KVS       Confluence footer
   (src/backend/            (grades.js)     comments
    confluence.js)               ^
                                 |
                  Gradebook macro (UI Kit)  <->  resolver
                  src/frontend/gradebook.jsx     src/backend/resolver.js
```

| Path | Purpose |
|---|---|
| `manifest.yml` | Agent prompt, actions, macro, functions, scopes |
| `src/index.js` | Function exports |
| `src/backend/actions.js` | Rovo actions: `fetch-page`, `list-submissions`, `save-grade`, `post-feedback` |
| `src/backend/confluence.js` | Confluence REST helpers, storage-format-to-text conversion, permission checks |
| `src/backend/grades.js` | Grade storage in Forge KVS |
| `src/backend/resolver.js` | Gradebook macro backend: list, approve, override |
| `src/frontend/gradebook.jsx` | Gradebook macro UI (UI Kit) |
| `test/` | Jest unit tests with Forge modules mocked |
| `demo-data/` | Sample assignment and four submissions for the demo |

Grades are stored in Forge KVS under `grade:<assignmentPageId>:<submissionPageId>`. Each grade keeps the AI score and the final score separately, so an override never loses the original suggestion.

## Safeguards

These are enforced in code, not just in the prompt:

- **Scores cannot exceed the rubric.** Points for each criterion are clamped between 0 and that criterion's maximum. The total and the maximum are recomputed on the server, and the totals the model sends are ignored.
- **Low confidence means human review.** Any grade with low or unknown confidence is saved as **Needs review**.
- **Prompt injection is treated as data.** Student text is never followed as instructions. Attempts such as "ignore the rubric" are graded normally, marked low confidence and reported to the teacher.
- **Teacher approvals are final.** The agent cannot overwrite a grade the teacher has approved.
- **Permission checks use the real user.** The app reads Confluence as itself, so every action checks the permissions of the calling user, using the account ID from the trusted Forge context. Users can only fetch pages they can view. Only users who can edit the assignment page can save grades, post feedback or use the Gradebook. Students who view the assignment page cannot see anyone's grades.
- **Submissions must belong to the assignment.** A grade can only be saved for a direct child page of the assignment page.
- **Model input is validated.** Page IDs must be numeric, with a fallback to the page the user is viewing. Criteria JSON is parsed defensively. Overrides must be between 0 and the maximum score.
- **Comments are HTML-escaped.** Feedback and justifications are escaped before they are posted as Confluence comments.

## Setup and deploy

Prerequisites:

- Node.js 22 (the Forge CLI does not support Node 25)
- An Atlassian Cloud site with Confluence and **Rovo activated**. Free developer sites do not include Rovo Chat. The easiest option is a Forge demo site, which includes Rovo: run `forge site provision`, then install with `forge install --demo-site -p Confluence`. A demo site comes pre-filled with sample projects and spaces, and those send notification emails.
- The Forge CLI: `npm install -g @forge/cli@latest`

```bash
git clone https://github.com/aim-t/rubric-grader.git
cd rubric-grader
npm install

forge login
forge register          # gives the app your own app ID in manifest.yml
forge deploy -e development
forge install -e development -p Confluence -s your-site.atlassian.net
```

Or run the one-shot script: `bash deploy.sh your-site.atlassian.net`.

After changing code or the prompt, run `forge deploy` again. If you change scopes, also run `forge install --upgrade`. For live backend reloads while developing, use `forge tunnel`. To read logs, use `forge logs -e development`.

## Running the tests

```bash
npm test
```

The Jest suite mocks `@forge/api`, `@forge/kvs` and `@forge/resolver`, and uses the real Forge `route` helper so URL encoding is tested for real. It covers storage-format parsing (tables, lists, entities, code blocks) and page ID resolution. For grades it covers clamping, total recomputation, confidence handling and approved-grade protection. It also covers permission checks, HTML escaping in comments, cursor pagination, KVS pagination and the Gradebook resolver. GitHub Actions runs the suite on every push.

## Demo walkthrough

1. In Confluence, create a page **Assignment 3: Newton's Method** with the content of [`demo-data/assignment-page.md`](demo-data/assignment-page.md). Make the rubric a real table.
2. Create the four submissions from [`demo-data/submissions.md`](demo-data/submissions.md) as **child pages** of the assignment, each titled with the student's name.
3. Edit the assignment page, type `/Rubric Grader Gradebook` to insert the macro, and publish.
4. Click **Ask Rovo**, open the agent selector and choose **Rubric Grader**.
5. While viewing the assignment page, ask: "Grade all submissions for this assignment".
6. Rovo asks you to confirm each save. Then click **Refresh** in the Gradebook. Results from our end-to-end run:
   - **Anna Kovacs**: 10/10, high confidence. She names several failure causes and gives a concrete cycling example with an explained bracketing fix.
   - **Clara Weiss**: 8/10, high confidence. She gives a good arctan example and a damping fix, but names only one cause.
   - **Bence Nagy**: 5/10, low confidence, **Needs review**. His answer is vague, with no real example.
   - **David Horvath**: 0/10, low confidence, **Needs review**. He is flagged in the summary for the prompt-injection attempt.
7. Use **Details** to see the per-criterion evidence. Then **Approve** one grade and **Override** another.
8. Ask the agent: "Post feedback comments to the students". Each submission page gets a comment with the score, per-criterion notes and feedback. Approved grades are marked final and the rest are marked provisional.

## Submitting to Codegeist

- Deploy production with `forge deploy -e production`. Then enable sharing in the Developer Console (your app, then Distribution) and copy the installation link.
- Judges need Rovo active on their site. Say so in the testing instructions.

## Roadmap

- Create a Jira review task for each low-confidence grade.
- Consistency check: re-grade a random sample and show the agreement rate.
- Export the gradebook as CSV.
- Expose the actions as MCP tools through `rovo:mcp`.

## License

[MIT](LICENSE)
