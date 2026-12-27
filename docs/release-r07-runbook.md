# ZapFlow R07 operational runbook

Prepared from cd9fa3c with the follow-up validator and E09 fixes. **Pending authorization.** Use only in an approved window. The current [decision](release-r07-audit.md) is NO-GO. Names, storage layout, recovery targets and routing controls must be verified by the operator. Never run seed, migration rehearsal or browser fixture scripts on operational data.

## 1. Preflight before scheduling

- [ ] Record change ID, operator, decision owner, finance and inventory reviewers, start/end times, allowed data loss, recovery time target, maximum outage and escalation channel. Measure restore, startup and verification duration in rehearsal. Latest abort time equals window end minus measured rollback duration and agreed margin. Stop if the window cannot accommodate both paths.
- [ ] Build from a clean export of the exact commit. Record image digest, platform and build log. The local rehearsal candidate was sha256:59ecc8c877c857ae44da44c07d8f3ee6a1ec76c4ae8ff179ab6e2e3483c5d4d8 with no bind mounts. Rebuild and rerun both browser suites if the release commit differs. Require ok=true and E01–E14 individually PASS. E09 verifies a new ID, item count, total and unchanged source. Separately check copied line details, financial and stock effects and persistence after reload. Test the previous image with its own restored pre-upgrade copy.
- [ ] Inventory previous image digest, launch specification, config and secret references, effective data directory, working directory, user, permissions, mounts, port, restart policy, ingress, queues, schedules and all writers. Preserve the previous image locally. Record no secret values in tickets. Confirm how to hold and replay inbound events without duplicate sends. If outbound effects cannot be fenced, stop.
- [ ] Budget storage for original, protected backup, candidate, independent restore and SQLite growth. Include rede.sqlite, crm.sqlite, unidades, WAL/SHM/journals, keys, sessions, audio, media and any external mounts. Check old working-directory data/media/orders separately. A unit export omits file bytes. Preserve conflicting originals and resolve by recorded hash before proceeding.
- [ ] Rehearse on a consistent authorized copy with network isolated and schedulers, automatic replies and external effects contained. Protect sensitive copies and restrict logs. Prove recovery from the backup itself. Record baseline, expected migration changes by ID, elapsed times and checks below. Obtain sign-off before the freeze.

## 2. Verification procedure for each copy

Use a separate writable scratch restore for SQLite recovery, keeping the backup immutable. Never open the protected original for validation. Check the central database and enumerate all units, including inactive ones, using read-only SQLite queries.

~~~sql
PRAGMA integrity_check;
PRAGMA foreign_key_check;
SELECT id, principal, arquivo, status FROM rede_unidades ORDER BY id;
~~~

Require one ok result and zero FK rows on every database. Map the principal to crm.sqlite and others to unidades/<arquivo> or unidades/<id>.sqlite. Match identities, files and table inventory against the baseline. For each unit confirm orders, products, stock_movements, fin_entries and fin_entry_payments where expected. After migration require order_lines, order_line_migration_issues and order_attachments. Confirm each unit actually initialized. An unopened unit is unverified.

The Docker runtime omits scripts. Supply the pinned validator separately, read-only, to a network-isolated Node 24 helper. Keep the restored shared data layout, including media/orders and unidades/<arquivo>, in scratch storage. The validator locates media from the shared root for both primary and secondary databases. Never move the real database or edit stored paths to satisfy a check.

~~~sh
# Inside the isolated helper. Supply an independently reviewed JSON file per unit.
set -eu
: "${UNIT_DB:?set scratch database path}" "${EXPECTED_JSON:?set reviewed manifest path}"
test -s "$UNIT_DB" && test -s "$EXPECTED_JSON" || exit 1
export EXPECTED_MANIFEST="$(cat "$EXPECTED_JSON")"
node -e 'const m=JSON.parse(process.env.EXPECTED_MANIFEST);for(const k of ["orders","orderLines","migrationIssues","orderTotalCents","financialEntries","payments","inventoryMovements","attachments"])if(!Number.isSafeInteger(m[k])||m[k]<0)throw Error(k)'
node /audit/validate-r073c-db.mjs "$UNIT_DB"
~~~

Use this command for the migrated state. Require exit zero, ok=true and no failures. Derive expected counts from the frozen source and approved deltas. Preserve pre-existing multi-item lines. Never copy candidate results into the expected file. On each migrated unit also run these exception queries.

~~~sql
SELECT order_id, issue_code FROM order_line_migration_issues;
SELECT o.id FROM orders o LEFT JOIN order_lines l ON l.order_id=o.id
GROUP BY o.id HAVING COUNT(l.id)=0 OR COUNT(l.id)<>o.items_count
 OR SUM(l.line_total_cents)<>ROUND(o.total_amount*100);
SELECT l.id FROM order_lines l LEFT JOIN orders o ON o.id=l.order_id WHERE o.id IS NULL;
~~~

Require zero unexplained rows. The two synthetic issues are not an operational allowance. Compare source and target by ID for order quantities, totals, stages, historical costs and snapshot composition, receivables by origin, payments and paid amounts, stock movements and dedupe keys, product balances and reservations. Verify every attachment ID, unit, order, line, relative path, byte count and SHA-256 against the source. Verify a representative authenticated download per unit. Repeat after restart. Any unexplained delta blocks release.

## 3. Cutover while writes remain frozen

1. Announce maintenance. Hold inbound events durably, record queue offsets and last accepted transaction, drain requests and stop all writers and automatic restarts. Confirm no external sends or concurrent DB owners. Start the outage clock.
2. Take a complete cold backup, record checksums, ownership and timestamp, and protect it from changes. Keep the previous volume untouched. Restore into a fresh candidate volume. Verify file inventory and checksums before first boot. Recompute the frozen baseline and expected deltas.
3. Start only the pinned candidate against the restored volume, isolated from traffic and integrations. Verify the mount and process identity first. Watch startup logs, disk and time. Check HTTP 200 at /api/auth/status on the configured internal port (default 4180), existing account login and correct unit list. An unexpected setup screen is a stop signal.
4. Complete section 2, restart once and repeat comparisons. Verify existing orders, finance, inventory, PDF and attachment access without business writes. Keep mutation tests on an expendable sibling copy. Compare remaining time with the abort deadline.
5. Record the owner's explicit release decision. If approved, route to the candidate only, resume a single consumer per integration and release held events in order with deduplication. Record first new write and first outbound effect. Monitor errors, locks, disk, queue lag, duplicate sends, payments, stock and attachment failures through the agreed observation window. Preserve rollback materials until signed closure.

## 4. Rollback

**Trigger immediately** on wrong volume or unit, failed health/login, integrity or hash error, unexplained data difference, repeated migration changes, uncontrolled side effect, missed deadline or loss of monitoring.

- **Before new writes or external effects** keep ingress held. Stop the candidate and its restart policy. Preserve its volume and logs separately. Restore the previous digest and configuration with the untouched previous volume or a verified fresh restore of the frozen backup. Never point old code at migrated files. Verify identity, health, login, baseline counts, balances, attachments and queue offsets. Resume one writer and replay only unprocessed events after authorization.
- **After writes or external effects, or if uncertain** freeze again immediately. Snapshot both states and preserve event IDs, payments, messages and stock deltas. Do not switch to the stale volume or blindly replay events. Reconcile accepted changes and external acknowledgments with the business owners. Test a forward repair or reviewed replay on a separate restore. Reopen only after data-loss and recovery targets are met or an explicit exception is approved. If recovery fails, remain in maintenance and escalate.

## 5. Decision record

Capture UTC timestamps, operator and approver, old/new digests, backup ID and checksum, unit list, manifest and log locations, exceptions, restore time, abort deadline, queue offsets, last old and first new write, GO/NO-GO, rollback outcome and observation sign-off. Store sensitive evidence in the approved restricted location.

## Parada segura da foundation (P3)
Antes de manutenção, bloquear novas entradas, pausar automações e desconectar QR sem apagar a sessão. Usar docker stop -t 40; prazo interno 30 s. Confirmar saída 0, log de shutdown concluído e integridade dos bancos antes de reiniciar/backup. Exit 1 ou 137 significa drenagem não confirmada: manter bloqueio de entradas, revisar trabalho pendente e consistência, não declarar sucesso. A instalação antiga ainda não tem o tratador e exige quiescência antes de parar. O ensaio não homologa WhatsApp/LLM reais ativos.
