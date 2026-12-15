# ZapFlow R07 release decision

15 December 2026 · baseline cd9fa3c912e65034faf6724f31c569afe421d589 · validator and E09 fixes in the subsequent commit

**GO for isolated rehearsal. NO-GO for operational cutover.** The synthetic results support proceeding to an authorized preflight. They do not establish that a specific production image and a recoverable copy of every unit are ready. No operational access, release approval or deployment occurred.

## Evidence and scope

The criteria below come from [the map](../map/AGENTS.md), [order invariants](../map/processes/multi-item-order.md), the R07 scripts and [the recorded rehearsal](release-r07-validation.md). No separate signed release checklist was found in the tracked tree. This update reran the source suite, typecheck, build, isolated migration and both browser suites against a local Docker image. It also exercised the validator's empty database, secondary unit and corruption cases.

| Gate | Finding | Evidence and limit |
|---|---|---|
| Build and regression | Pass on source | The current run passed 126/126 enabled files, typecheck and build. Two local customer tests remain excluded by the runner. Vite reported large chunks. |
| Browser | Pass on immutable local image | R07.2a recorded login, PDF and mobile. R07.2c reported all 14 PASS. [E09](../scripts/e2e-r07-2c.mjs#L159) now requires one new order ID, matching totals and item count, and an unchanged source. The harness catches failures, so inspect every JSON result. |
| M10 | Pass on fixture | Legacy bbbe7e2 to candidate added one 10,000-cent receivable. One payment of 7,000 against 20,000, two movements, stock 12 and reserved 2 survived. Restart and cold copy matched. The [fixture assertions](../scripts/m10-manifest.mjs) assume one line per order and fixed counts. They cannot certify arbitrary databases. |
| Migration | Pass on Linux fixture | 9,998 valid orders plus two deliberate issues, 54,344,157 cents and 2,500 snapshots preserved. Integrity OK and zero FK errors. [Worker](../scripts/migration-r07-3-worker.mjs) loads order lines only. WAL growth triggered interruption, with no exact committed row count at kill. Direct Windows execution failed because the worker imports a Windows path as an ESM URL. The Linux container rerun passed. |
| Attachments | Pass on fixture | Two files restored and hashed. R05 exercised missing, corrupted and restored bytes. A synthetic secondary unit with valid media passed the validator and same-size corruption failed. No automatic relocation of older files from a different working directory. |
| Deployable artifact | Pass for isolated fixture | Built local image zapflow:r07-release-candidate, digest sha256:59ecc8c877c857ae44da44c07d8f3ee6a1ec76c4ae8ff179ab6e2e3483c5d4d8. Both isolated containers reported healthy with zero bind mounts. The image contains the application and built client, while the E2E scripts ran from the working tree. The final rebuilt image passed E01–E14 after the last E09 change. Commit identity still requires recording after the local commit. |
| Recovery and data | Open | No authorized inventory, full restore proof, per-unit reconciliation, timing or accepted rollback window for the intended environment. |

## Confirmed limitations

1. [Validator](../scripts/validate-r073c-db.mjs) now rejects a missing or incomplete expected manifest and missing release tables. Regression checks rejected an empty database, accepted a valid attachment in a secondary unit and rejected same-size corrupted bytes. Supply independently reviewed expected values for each unit.
2. The validator resolves media from the shared data root for both principal and secondary units. Preserve that directory layout when staging a copy.
3. A passing aggregate can conceal offsetting differences. Compare business keys and amounts per record. The SQLite file digest alone excludes WAL content.

## Decision to record

Change to GO only when the [runbook](release-r07-runbook.md) preflight evidence is attached, the candidate digest is fixed, duplication is independently proven and the release owner approves the window. Reopening traffic requires separate verification of the final frozen copy. Any missing evidence keeps the corresponding gate closed.
