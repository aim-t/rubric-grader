# Privacy Policy: Rubric Grader

Last updated: 22 December 2026

Rubric Grader is an Atlassian Forge app for Confluence, built by Aiman Tariq for Atlassian Codegeist 2026.

## What data the app processes
- Confluence pages you point it at: the assignment page (question and rubric) and its child pages (student submissions). The app reads them only to grade them when a user asks the Rubric Grader agent to.
- Grades it creates: scores, per-criterion justifications, confidence levels, feedback text, status, and the Atlassian account ID of the user who graded or approved a grade.

## Where data is stored
- Grades are stored in Forge storage (Key Value Store), which is hosted by Atlassian within your Atlassian site's environment. The developer runs no separate servers or databases.
- Feedback comments are written to your Confluence pages only when a user asks the agent to post them.

## Sharing
- The app does not send data to any external service or third party. AI processing is done by Atlassian Rovo, under Atlassian's own terms.
- The developer does not sell, share or access your data.

## Retention and deletion
- Grades remain in Forge storage until the app is uninstalled, at which point Atlassian deletes the app's stored data according to its Forge data lifecycle.

## Contact
Questions or requests: https://github.com/aim-t/rubric-grader/issues
