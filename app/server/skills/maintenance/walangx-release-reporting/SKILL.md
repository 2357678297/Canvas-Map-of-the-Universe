---
name: walangx-release-reporting
description: Maintain WalAngX's persistent release-summary ledger before and after every production deployment. Use for website changes, release summaries, maintenance notices, deployment validation, product announcements, rollback notes, and Agent handoff.
---

# WalAngX Release Reporting

The release ledger is the shared memory for all Agents and administrators. Read the latest entries before modifying website code or preparing a deployment.

## Required Workflow

1. Read current release records from the admin maintenance window or `GET /api/admin/release-reports`.
2. Create one draft for the current change. A draft must contain both summaries.
3. Keep the user-facing summary short, factual, and limited to user-visible behavior. It must not contain source paths, code details, provider names, credentials, debugging steps, deployment paths, or unrelated maintenance.
4. Write the internal summary for Agent and administrator handoff. It may include scope, validation intent, rollback impact, and residual risk, but never secrets.
5. Run the standard deployment workflow with the release report ID. Do not describe a change as live before its verification state is `verified`.
6. On successful deployment, confirm the deployment time, health check, static entry verification, and the affected user workflow.
7. On failed or absent verification, clear the user-facing candidate and record the failure or rollback explanation. Never publish a failed entry.

## Publication Rules

- Raw release records remain visible for the latest 24 hours; pending drafts and in-progress deployments remain visible until resolved.
- Verified user-facing summaries are merged into one editable digest per Beijing calendar day. New verified releases append to that digest without duplicating existing entries.
- Daily digests are presentation summaries, not deployment evidence. Administrators may shorten or delete them without deleting the underlying release record while it remains in retention.
- The next Beijing calendar day creates a new digest; never append a release to a different date.
- Product announcements are manual. Only an administrator may publish a `verified` record to the existing product announcement channel.
- Withdrawing a product announcement only changes product display state. It does not delete release evidence.

## Handoff

When handing off work, state the release report ID, its current state, the latest verification evidence, and whether product announcement publication is still pending.
