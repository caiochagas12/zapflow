# R08 local validation

Baseline: `2a6621fb92dba6d2394c524fc8020836bbf8ea2c`. All instances below were disposable local Docker containers. No operational access, push, or deploy.

## Acceptance evidence

`node scripts/test-r08-order-creation.mjs` passed all 14 scenarios:

| Scenario | Verified behavior |
| --- | --- |
| R08-01 | Default 50% deposit, zero received, production blocked before deposit. |
| R08-02 | Two lines, discount and freight yield 29000 cents; quotation and receivable agree. |
| R08-03 | Initial Pix receipt leaves 14500 cents outstanding and permits production. |
| R08-04 | Full upfront terms require 30000 cents. |
| R08-05 | Delivery terms require no initial deposit but retain 30000 cents outstanding. |
| R08-06 | Custom deposit correctly tracks deposit and total outstanding. |
| R08-07 | Recorded exception has actor, reason, timestamp and does not fabricate payment. |
| R08-08 | Invalid financial, date, user, item and catalog input is rejected without creating orders; paid amount cannot be erased by shrinking total. |
| R08-09 | Preexisting order remains free of the new payment gate. |
| R08-10 | Identical retry returns same order and one payment; changed retry conflicts. |
| R08-11 | Deadline, event, priority, delivery and responsible metadata persist. |
| R08-12 | Duplicate and line edits refresh totals and deposit; notes-only edit preserves lines. |
| R08-13 | New contact is created or reused; unknown and cross-unit contacts are rejected. |
| R08-14 | Forced payment write failure rolls back order and receivable. |

## Gates and browser evidence

- `npm run typecheck`: passed.
- `npm run build`: passed, with existing chunk-size and mixed-import warnings.
- `npm test`: 127/127 files passed.
- `npm run e2e:r07.2c`: E01–E14 passed against disposable local image.
- `npm run e2e:r07.2a`: passed synthetic login, PDF download and mobile viewport against disposable local image.
- `node scripts/e2e-r08.mjs`: passed against immutable `zapflow:r08-final-local` image at local port 4228. UI created order `ord_09a5f765fab4` with two lines, 29000-cent total and 14500-cent initial payment; API reads checked persistence and unchanged catalog price.
- `python -I map/_tools/links.py map`: 29 files, 130 links, zero broken.

Screenshots are stored outside the repository at `C:\Users\caioc\.codex\visualizations\2026\12\15\01a27b27-24ad-76a0-a2a9-f42855695321\r08\`: `desktop-order-form.png`, `mobile-order-form.png`, `multi-item-configuration.png`, `financial-summary.png`, `successful-saved-order.png`, and `validation-errors.png`.
