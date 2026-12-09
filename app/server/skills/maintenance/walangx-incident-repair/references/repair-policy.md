# Repair Policy

| Category | Default handling | Automatic mutation |
| --- | --- | --- |
| Authentication (401/403) | Record the failed provider and request a credential review. | Never change credentials; configuration isolation still requires threshold and baseline checks. |
| Rate limit (429/quota) | Open the runtime circuit immediately for the configured cooldown. | Automatic reversible runtime isolation; recovery requires a real probe. |
| Timeout/upstream 5xx | Count failures inside the configured window. | Open the runtime circuit at threshold; recovery requires a real probe. |
| Invalid request | Compare adapter, resolution, ratio, quality, and upstream model to baseline. | Never modify adapter or request fields automatically. |
| Invalid response | Preserve the sanitized response summary and inspect the adapter. | Never modify parser code automatically. |
| Restart interruption | Mark retry eligibility and inspect deployment history. | Do not change routing automatically. |
| Terminal job with reserved billing | Compare output count with reservation outputs. | Commit only returned successful outputs and release missing/failed outputs. |
| Orphan billing reservation | Record job ID, user ID, and pending output count. | Never release automatically. |
| Duplicate charge/refund ambiguity | Compare job, ledger, and reservation idempotency keys. | Never issue credits or refunds automatically. |
| Queue backlog | Identify model, age, and active worker evidence. | Recommend pause or concurrency changes; no automatic queue deletion. |
| Static asset route loss | Compare `public`, `dist`, entry assets, and release manifest. | Only use unified release validation; never overlay a partial bundle. |
| Mixed/old frontend build | Compare current release ID and entry hashes. | Roll back only to the declared direct parent with verified hashes. |
| Login/session loss | Inspect refresh rotation, cookie scope, SameSite, clock, and storage evidence. | No automatic authentication policy changes. |
| Payment callback/order mismatch | Inspect signature result, provider order, internal order, and idempotency. | No automatic payment completion or refund. |

Evidence required before the executable playbook:

1. The failed supplier has the configured consecutive failures inside the configured time window, with no later successful route event.
2. The failed supplier and an active same-logical-model fallback both have a fresh successful baseline.
3. The administrator confirms the action and accepts one baseline verification request to the fallback.

On validation failure, restore the exact pre-action model flags and return `rolled_back` with the backup ID.

Runtime circuits are separate from model `active` and `visible` flags. A circuit may close only after a successful direct provider probe. A green scheduled probe does not erase a later real-route failure without a new recovery probe.

Release rollback must verify both backend and frontend SHA-256 manifests. Reject arbitrary backup paths, implicit "latest backup" selection, non-parent targets, and missing manifests.
