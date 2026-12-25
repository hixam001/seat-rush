# Dead code report (delivery stage 2/4)

Project: CommonJS Node.js (no TypeScript, so `tsc --noUnusedLocals` and ts-prune don't apply).

## Tooling used

- `npx knip@5 --no-progress`: unused files, exports and dependencies.
- `npx eslint . --rule '{"no-unused-vars":["error",{"args":"all","argsIgnorePattern":"^_","caughtErrors":"all"}]}'`: the JS equivalent of `noUnusedLocals`.
- `grep -rlw <symbol> .` (excluding `node_modules`, `.git`) for every candidate. This covers src, tests, e2e, scripts, db, docs, package.json and logs. That catches string, config, route-table and doc references.
- Dynamic-access check: `grep -rnE "require\([^'\"]" src scripts e2e tests db` found no non-literal `require`. Every importer of the changed modules uses destructuring (`const { x } = require(...)`), so no code accesses these modules as a namespace or by computed key. The app has no DI container. Routes are wired explicitly in `src/app.js`.
- Commented-out code: `grep -rnE "^\s*//\s*(const|let|var|if|return|await|function|...)"` over src, scripts, db and e2e found nothing.

Knip results: **no unused dependencies or devDependencies**, and no unlisted or unresolved imports.
ESLint results: unused locals only in `tests/db/mongo.test.js:135` and `tests/worker/outbox.test.js:147` (tests, never touched). None in src, scripts, db or e2e.

## Removed

Every removal deletes an entry from a `module.exports` object. The symbol itself stays because its own module still uses it. Knip reported each one as an unused export. `grep -rlw` found each one only in its defining file. The symbol doesn't appear in docs, the API contract or package.json, so it is not a documented public export. Nothing could reach it, because every importer destructures named keys and none of them names it.

| File | Export removed | Evidence |
|---|---|---|
| `src/bookings/validation.js` | `PAYMENT_METHODS`, `SEATS_DEFAULT_LIMIT`, `SEATS_MAX_LIMIT` | knip unused export. Grep matches only the defining file. Sole importer `src/routes/bookings.js` destructures validators only. |
| `src/config/index.js` | `DEFAULTS` | knip unused export. Grep matches only the defining file. Importers take `config`, `buildConfig` or `REQUIRED`. |
| `src/events/validation.js` | `DEFAULT_LIMIT`, `MAX_LIMIT`, `DEFAULT_RADIUS_KM`, `MAX_RADIUS_KM` | knip unused export. Grep finds them only here and as separate locals in `src/reviews/validation.js`. |
| `src/reviews/validation.js` | `DEFAULT_LIMIT`, `MAX_LIMIT` | knip unused export. Grep finds them only here and as separate locals in `src/events/validation.js`. |
| `src/repositories/events.js` | `toSummary`, `toDetail` | knip unused export. Grep matches only the defining file. `app.js` imports `createEventsRepo`. Tests use other exports. |
| `src/repositories/reviews.js` | `toReview`, `buildFilter` | knip unused export. Grep matches only the defining file. `app.js` and `scripts/load/lib.js` import only `createReviewsRepo`. |
| `src/workers/holds.js` | `DEFAULT_INTERVAL_MS` | knip unused export. Grep matches only the defining file. `app.js` imports only `startHoldSweeper`. |

## Kept

- `db/mongo/lab_practice/01_seed.mongosh.js` and `02_lab07..13*.js` (knip "unused files"): these run by path glob with mongosh from `scripts/lab-mongo.sh`, which backs `lab:seed:mongo` and `lab:verify:mongo` in package.json. They are seed and lab scripts.
- `src/workers/outbox-core.js` exports (`backoffDelay`, `SELECT_PENDING_SQL`, `MARK_PROCESSED_SQL`, `BACKLOG_SQL`, `DEFAULT_*`): `src/workers/outbox.js` re-exports them via `{ ...core }`, and `tests/worker/outbox.test.js` imports `backoffDelay` and `SELECT_PENDING_SQL` through that path. Knip misses spread re-exports. The rest stay because they are part of the same re-exported worker surface (doubt, so kept).
- `db/mongo/*` exports (`ACTIVITY_TYPES`, `BOOKING_STATUSES`, `STATUS_BY_TYPE`, pg-mirror constants, `refreshRatings`, `LAB_COLLECTIONS`, `buildLabData`): these are schema, seed and lab modules. The rules say never to remove them.
- `scripts/load/lib.js` (`OUT_DIR`, `STATE_FILE`, `RESULTS_FILE`), `scripts/load/mongo-explain.js` exports, `scripts/stack.js` `SILENT`: these belong to scripts referenced from package.json and docs (load tests, demo).
- `tests/helpers/db.js` and `tests/setup.js` exports, and unused locals in tests: tests and fixtures are never touched.
- Duplicate `wrap(fn)` async handler in `src/routes/{auth,bookings,events,reviews}.js` and duplicate `bad()` in the validation modules: no single shared copy exists. Merging them would add a new module, and this stage allows deletions and import clean-up only.
- Unreachable branches: none found with confidence. Unused CSS: not reviewed for the web frontend (`public/`, `web/`), which was added after this review.
