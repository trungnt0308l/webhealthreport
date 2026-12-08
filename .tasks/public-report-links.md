# Public report links

Objective: restore public viewing of every report link, including historical and weekly monitoring reports, as confirmed by the user.

Status: implementation and local verification complete; user authorized deployment and commit. Preparing the existing production Pages project on `fix/public-report-links`, based on deployed DNS hotfix `7432848` after fetching origin. Existing uncommitted DNS checkpoint, AGENTS.md, lesson and security-documentation changes are preserved and excluded from this task's commits.

Decisions and boundaries:
- The report GET handler owns public read access by opaque scan ID. Existing access_scope and ownership fields continue to govern scan processing and email actions; no database migration is needed.
- Server authorization controls issue suppression. Public viewers receive report data and live overlays, with management controls available only to the owner/admin.
- The React report page must load without waiting for Auth0 or successful token acquisition. Optional authenticated management loading must not replace a successful public report with an error or stale data.
- Preserve no-store, no-referrer, noindex, route/method restrictions, protected account/admin APIs and scanner/network behavior.

Implementation:
- Public report GET reads by parameterized scan ID without changing persisted access scopes or the migration. Cached historical reports, generated monitored reports and retained reports are publicly readable. Server-derived canEmail/canSuppress flags override cached flags.
- Optional owner/admin permission checks reuse the existing principal verification. The page fetches public data immediately and loads management permissions separately; failed or stalled Auth0/token/permission requests do not remove report data. Nonowners receive no issue-hiding controls. Owner and admin controls call their respective authorized mutation endpoints.
- PRODUCT.md and production security documentation describe public report capabilities and the retained protected actions. Added a lesson explaining the hardening regression and durable coverage.

Verification:
- Before implementation, the tracked historical-report test reproduced the old 404 instead of 200 inside the built Pages Worker, with disposable D1 and the actual migration default.
- All 89 API/D1 tests pass, including public reads with invalid/foreign credentials, ownership after deletion, denied anonymous/nonowner suppression and successful owner/admin suppression.
- All six workerd tests pass under production compatibility settings. Public historical/monitored/deleted-site report reads, live suppression overlays, stale cached permission overrides, readiness/missing-link responses, protected actions, route aliases and response headers are covered. Networking remains disabled except controlled fixtures.
- All 18 focused Chromium security/deletion tests pass, including anonymous weekly reports, Auth0 initialization, failed/stalled token acquisition, optional permission-request failure, nonowner viewing and owner/admin issue management. Browser API/auth responses are controlled fixtures; these are separate from the real workerd/D1 checks.
- Vite production build, scheduler dry-run packaging, documentation relative-link/anchor checks and final diff checks pass. No lint/type-check scripts exist. Workerd requires approved execution outside the Windows sandbox; the initial sandbox startup failure was rerun successfully.

Rollout: commit the verified application changes and task-owned documentation, deploy Pages to the existing production branch, verify current provider configuration and public historical/weekly report reads on both production and exact deployment hosts, and exercise anonymous denial for protected actions. No migration or scheduler deployment is needed. Preserve existing deployment snapshots; no deletion, push or PR requested.

Remaining limits: live rollout verification pending. No scheduler code or network/scanning behavior changed. The full legacy browser suite was not rerun; its previously documented 19 stale selector/expectation failures are not counted as passing. No live end-to-end scan, Auth0 session or payment/email action was attempted.
