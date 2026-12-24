# Dry run 2026-12-24 (ticket t_fbbe1344)

Each `NN-*.log` file holds one command and its real output. The first two lines are the command and
`# <UTC time> PG_DATABASE MONGO_DB PG_USER`, and the last line is `# exit=<code>`.
PostgreSQL: localhost, trust auth, database `seatrush_dryrun` (created by `db:setup`).
MongoDB 8.3: localhost:27017, **standalone**, database `seatrush_dryrun`. Some scripts also create throwaway databases named `*_<pid>` and drop them afterwards.
Environment: `PG_DATABASE=seatrush_dryrun MONGO_DB=seatrush_dryrun MONGO_URI=mongodb://localhost:27017 PG_PASSWORD=<placeholder> JWT_SECRET=<placeholder>`.
`results.jsonl` is a copy of `scripts/load/out/results.jsonl`. Its first 5 rows (L4 to L8) come from attempt 1.

| Log | Command | PG_USER | Result |
|---|---|---|---|
| 00 | `npm run db:setup` | postgres | exit 0 |
| 01 | `npm run db:seed` | postgres | exit 0 |
| 02 | `npm run db:mongo` | postgres | exit 0 |
| 03 | `npm run lint` | postgres | exit 0 |
| 04 | `npm test` | postgres | exit 0: 172 tests, 160 pass, 12 skipped |
| 05 | `npm run test:integration` | postgres | exit 0: 37/37 pass |
| 06 | `npm run load:prepare` | postgres | exit 0 |
| 07-09 | `npm run load:L1` / `L2` / `L3` | seatrush_app | exit 0, all checks ok |
| 14-18 | `npm run load:L4` ... `L8` | postgres | exit 0, all checks ok |
| 19 | `npm run load:verify` | seatrush_app | exit 0, 36/36 ok |
| 20 | `npm run demo:dry-run` | postgres | exit 0, 18/18 steps ok |
| 21-22 | `npm run lab:seed:postgres` / `lab:verify:postgres` | postgres | exit 0, 13/13 lab files ok |
| 23 | `mongod --replSet rs0` (for lab 13.5) | | **failed**: tcmalloc CPU check abort in the sandbox. `lab:verify:mongo` was not run because it writes to `lab_practice` |

Problems found during the run (reported, not hidden):
- Attempt 1 (logs **not kept**: the move step silently skipped the untracked files and the re-run overwrote them).
  With `PG_PASSWORD` empty, `load:prepare`, `L1` to `L3` and `load:verify` exited 1 with
  `Error: Invalid configuration: PG_PASSWORD is required but missing` (src/config/index.js:152). L4 to L8, the dry run
  and the lab runs exited 0. All of these were re-run with a placeholder password, which trust auth ignores. The logs above are from the re-run.
- `04-test-noenv.log`, `05-test-integration-noenv.log`: a first run where the environment file failed to load, so
  `PG_DATABASE`/`MONGO_DB` were unset. `test:integration` then used the defaults: PostgreSQL database
  `seatrush`, with self-cleaning fixture rows, idempotent re-application of the db/postgres scripts, and D6 index drops
  inside a rolled-back transaction. MongoDB used throwaway databases. This broke the "only seatrush_dryrun" rule. It was
  not intended, and it is disclosed here and in the ticket report.
