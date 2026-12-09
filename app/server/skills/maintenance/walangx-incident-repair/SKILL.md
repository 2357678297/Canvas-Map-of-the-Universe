---
name: walangx-incident-repair
description: Diagnose WalAngX failed tasks, provider outages, circuit state, billing reservations, restart recovery, release validation, and guarded rollback. Use for failed generation, provider errors, route repair, timeout, rate limits, authentication, empty responses, interrupted jobs, billing mismatches, static asset loss, mixed builds, or incident recovery.
---

# WalAngX Incident Repair

Use task diagnostics and provider-health baselines as the source of truth. Do not infer a failing supplier when immutable route events are absent.

## Workflow

1. State the failed task ID, logical model, request specification, route events, account state, and sanitized upstream error.
2. Classify the error using `references/repair-policy.md`.
3. Compare the current provider configuration with its latest successful baseline. A baseline contains no credential, prompt, or image data.
4. Check the server repair policy: consecutive failure threshold, failure window, baseline age, and an available baseline-backed fallback.
5. Only offer an action when the server marks it executable. State the evidence, mutation boundary, validation request, audit record, and rollback condition.

## Action Classes

- Diagnosis: read task, route, provider, circuit, billing, and release evidence. Never mutate state.
- Runtime containment: temporarily open a provider circuit or start a real recovery probe after administrator confirmation. Do not change provider configuration.
- Configuration containment: use the existing provider-isolation playbook only after threshold and baseline checks.
- Reconciliation: preview deterministic reservation actions. Apply only terminal-job commit/release actions; leave orphan reservations for manual review.
- Release: use the signed unified deploy script. Roll back only to the current release's direct parent after SHA-256 verification.

## Repair Boundary

- Do not claim a repair succeeded until its action status is `completed`.
- Treat `rolled_back` as a failed validation with the original state restored.
- Do not modify code, deploy releases, delete files, change credentials, issue refunds, or override user image requirements from natural-language Agent chat.
- Do not isolate a supplier after one failure. Require the configured consecutive-failure threshold from immutable route events.
- Validate a fallback with its successful baseline request. Do not update that baseline during repair validation.

## Allowed Executors

- `isolate_provider_and_verify_fallback`: snapshot provider flags, disable the failed provider, verify a same-model fallback, and restore on failure.
- `isolate_provider_runtime`: open a temporary circuit without changing model flags.
- `recover_provider_runtime`: run the saved real probe and close the circuit only on success.
- `restore_provider_baseline`: verify a disabled provider's current baseline before re-enabling it.
- `run_provider_probe`: create a health record and safe configuration baseline without user billing.

See `references/repair-policy.md` for scenario classification and evidence requirements.
