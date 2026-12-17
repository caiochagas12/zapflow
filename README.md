# ZapFlow OS — Integration Edition

ZapFlow is an open-source CRM and operations workspace for WhatsApp-based sales teams. It combines conversations, contacts, agents, catalog, approvals, finance, scheduling, tracking, and operational intelligence in a self-hosted application.

This repository is an integration fork of the original [matheusmongarde/zapflow](https://github.com/matheusmongarde/zapflow). The original Portuguese documentation is preserved in [`README.pt-BR.md`](README.pt-BR.md), together with the original credits and MIT license.

> This branch is a portfolio and engineering-integration artifact. It has been validated with local mocks, temporary databases, and simulated providers. It has not been validated against a live WhatsApp account or production providers.

## What this adaptation adds

The upstream product remains the foundation. The following changes are additive integration work, kept as separate commits in the history:

- **Automatic and Single-agent routing:** Automatic remains the default. Single-agent persists the selected primary agent, exposes the selector only in that mode, and keeps prompts, skills, and telemetry aligned.
- **Gemini truncation protection:** Gemini receives a minimum output budget of `Math.max(maxTokens, 2048)`, accounts for reasoning tokens, handles `finishReason`, and never forwards `MAX_TOKENS` responses as valid customer replies.
- **LLM Resilience v1.1:** bounded retries, per-attempt timeouts, a total time budget, exponential backoff with jitter, `Retry-After` handling, error classification, manual retry, structured telemetry, stale-response invalidation, and idempotency protections.
- **Human Approval v1:** persistent approval requests for discount, deadline, availability, payment, and out-of-catalog decisions. Authorization is permissioned, atomic, durable, and rendered deterministically before an AI continuation.
- **Catalog Resolution:** approval requests use exact persisted product IDs. IDs are validated against the current unit and current catalog state; approximate name matching and client-facing internal IDs are not used.
- **Repository navigation:** the [System Map](map/AGENTS.md) documents runtime objects, processes, responsibilities, and maintenance expectations.

The complete integration history is visible in Git; it is not squashed or rewritten.

## Engineering case study

**Problem.** A local business CRM needed predictable agent routing and safe customer-facing behavior when model responses fail or commercial decisions require human authorization.

**Approach.** I scoped an additive integration against the upstream project, separated changes into reviewable commits, and used AI-assisted implementation with human review. The key decisions were to reject truncated outputs, bound retry budgets, invalidate stale responses, and require persistent human authorization for sensitive commercial commitments.

**Validation.** The integration passed 119 test files, type checking, and production build according to the local verification reports. A separate Docker staging environment was used to verify startup, database initialization, routing configuration, and persistence. Backup, restore, and rollback were rehearsed with synthetic data.

**Release outcome.** The integration was subsequently migrated to the local operational installation using an independent restored volume, with the original volume and image retained for recovery. Local access, login, data preservation, and health checks were confirmed. No live WhatsApp transport was active during cutover; live provider behavior remains unverified.

```mermaid
flowchart LR
  A[Upstream baseline] --> B[Incremental integration]
  B --> C[Local tests]
  C --> D[Isolated staging]
  D --> E[Backup and restore rehearsal]
  E --> F[Local cutover]
  F --> G[Smoke checks]
  F -. rollback .-> H[Preserved original installation]
```

**Trade-offs.** Single-process coordination and ambiguous transport delivery remain explicit limitations. The release favors bounded execution and safe recovery rather than claiming exactly-once delivery or distributed readiness.

## Architecture

```mermaid
flowchart TD
  UI[React 19 + Vite UI] --> API[Express API]
  WA[WhatsApp adapters\nBaileys / Meta webhook] --> IN[Inbound pipeline]
  IN --> ROUTE[Agent routing\nAutomatic / Single-agent]
  ROUTE --> AI[LLM orchestration]
  AI --> RES[Resilience layer\nretry, timeout, budget, telemetry]
  RES --> PROVIDERS[Simulated or configured providers]
  ROUTE --> APPROVAL[Human Approval workflow]
  APPROVAL --> CATALOG[Persisted catalog validation]
  API --> DB[(Local SQLite data/)]
  UI --> API
  MAP[System Map] -. documents .-> API
  MAP -. documents .-> AI
  MAP -. documents .-> APPROVAL
```

The server binds to `127.0.0.1` by default and uses port `4180`. The local SQLite database and WhatsApp sessions live under `data/`; these files are runtime state and must never be published.

## Technology stack

- Node.js `>=22.13.0`, npm, and ES modules
- Express 5 backend
- React 19, TypeScript, Vite 6, and `@xyflow/react`
- SQLite-backed local persistence
- Baileys for optional QR-based WhatsApp connectivity and Meta Cloud API webhook support
- Configurable LLM providers, with local mock providers used by the test suite
- MapLibre GL, Lucide, Pino, QRCode, and Microsoft Edge TTS integrations already present in the upstream application

## Verified local setup

```bash
git clone https://github.com/caiochagas12/zapflow.git
cd zapflow
npm ci
npm test
npm run typecheck
npm run build
npm start
```

Open <http://127.0.0.1:4180>. For frontend-only development, use `npm run dev`.

The installer scripts from the upstream project remain available for supported local setups (`instalar.sh` and `instalar.ps1`). Do not run them against an operational installation without a backup and an explicit maintenance plan.

## Tests and security

The integration test runner covers the upstream suite plus focused routing, Gemini, resilience, human-approval, catalog-resolution, permissions, race, and stale-response scenarios. Validation performed for this branch includes:

- full suite: 119/119 test files passing;
- TypeScript typecheck and production build;
- System Map link validation;
- Gitleaks scans over the working tree and published history;
- `git diff --check`.

Tests use fictitious data, temporary or in-memory databases, and simulated providers. No real WhatsApp traffic or external LLM calls are required.

## Limitations and operational notes

- This repository does not claim production equivalence with the upstream installation or a live provider environment.
- In-process coordination locks require a single server process; distributed deployment needs a separately designed coordination layer.
- WhatsApp delivery can be ambiguous after a transport failure. The retry path therefore favors idempotency and manual recovery over unsafe automatic resends.
- Provider quotas, credentials, network behavior, Meta policy, and Baileys account safety remain environment-specific.
- Keep `data/`, SQLite databases, backups, credentials, encryption keys, and WhatsApp sessions outside Git and outside public artifacts.

## Project navigation

Start with [`map/AGENTS.md`](map/AGENTS.md). It links to the inbound-to-reply flow, routing effects, human handoff, runtime objects, and the System Map contract. Update the map when a change alters responsibilities, data ownership, or execution flow.

## Upstream, attribution, and AI assistance

The product, original architecture, Portuguese documentation, and original credits belong to the upstream project and its contributors. This fork preserves the upstream history and MIT license; it does not claim ownership of upstream work.

The integration changes were developed with AI-assisted tooling under human review. AI assistance was used for repository navigation, comparison, implementation support, and test generation; design decisions, scope control, security review, and release approval remain human responsibilities.

## License

ZapFlow is distributed under the [MIT License](LICENSE). See [`README.pt-BR.md`](README.pt-BR.md) for the preserved original documentation.
