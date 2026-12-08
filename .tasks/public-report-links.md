# Public report links

Objective: restore public viewing of every report link, including historical and weekly monitoring reports, as confirmed by the user.

Status: complete. User-authorized commit and production deployment are verified. Application commit `ae0157943a51f3b4c89680cc4d414956130581d2` is on `fix/public-report-links`, based on deployed DNS hotfix `7432848` after fetching origin. Existing uncommitted DNS checkpoint, AGENTS.md, lesson and security-documentation changes are preserved and excluded from this task's commits.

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

Rollout (2026-12-08):
- Production https://webhealthreport.pages.dev; Pages deployment `d79c7d44-205c-4619-80c2-d9ee51556975`, https://d79c7d44.webhealthreport.pages.dev. Provider confirms production branch `production` and application commit `ae0157943a51f3b4c89680cc4d414956130581d2`.
- Refreshed the existing expired Cloudflare OAuth session and confirmed account `2df48a3ca57ed976a484b0f4083c25cf`, project, production branch and D1 binding before deploying. Rebuilt Vite assets immediately before upload.
- Four baseline checks confirmed existing historical and weekly report links returned 404 anonymously on the previous production and exact deployment hosts.
- After propagation, all 94 live HTTP/content checks pass across production and the new exact deployment host: historical and weekly reports return 200 with no management/email permissions; protected processing, email, owner/admin and billing actions remain denied anonymously; missing/retired routes, aliases, methods, response policy and exact built HTML/JS/CSS are verified.
- All six live Chromium checks pass: existing historical and weekly reports on desktop, plus weekly reports on mobile, on both hosts. Requests carry no authorization; no sign-in or issue-management controls appear; mobile fits the viewport; zero CSP violations. These use real deployed APIs and stored completed reports, without authentication/API mocks.
- Initial verification briefly observed old app-shell assets and an old report 404 during deployment propagation. Repeated checks on both hosts then passed against the exact new build; no code change or second deployment was needed.
- Before/after provider comparison confirms existing variables, secret names, D1 bindings, compatibility settings and domains are preserved. The scheduler is unaffected and was not redeployed. Counts remain eight monitored sites, 458 scans, 438 reports and one subscription. No migration, scan creation, payment, email sending or protected user mutation was performed.
- All three pre-existing deployment snapshots are retained; provider lists four deployments after this release. No deletion, push or PR requested or performed.
- Safe provider/live-check summaries and scripts are retained in ignored `.wrangler/report-*`; no credentials, report capabilities or report contents are written to those summaries. Task-only documentation was staged separately to preserve earlier DNS edits.

Remaining limits: the full legacy browser suite was not rerun; its previously documented 19 stale selector/expectation failures are not counted as passing. No live end-to-end scan, authenticated owner/admin session or payment/email action was attempted; local regressions cover owner/admin permissions and mutations. No scheduler code or network/scanning behavior changed. All requested implementation, commit, deployment and available live report checks are complete.
