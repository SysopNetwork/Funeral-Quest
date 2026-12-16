# Testing Strategy

> **Status:** Unit tests exist for the foundation; see `BUILDING.MD` for the commands. The other layers arrive with the engine and clients.

## Layers

| Layer | Tool | What it proves |
|---|---|---|
| **Rule tests** | Vitest, seeded `Rng`, fake `Clock` | Every formula and branch in `GAMEPLAY.MD`: prices, odds thresholds, BP math, psych checks, battle damage, bank rounding, maintenance order. Each test cites the section it covers |
| **Invariant tests** | Vitest | Properties that must always hold: BP, turns and tags never go negative; `bp_today` never goes below 0 through `exp_mod`; a sale never charges above the budget; tokens are single-use; two-player actions are atomic |
| **Engine scenario tests** | Vitest, in-memory repositories | Multi-step flows: a full negotiation, a walk-out that rewards another player, a break-in through a padlock, arson against a smoke detector, a maintenance and tournament rollover |
| **Integration tests** | Vitest + a real MariaDB (a disposable test schema) | Migrations, repositories, transactions and row locks, restart recovery of encounters |
| **API tests** | Fastify `inject` | Authentication, CSRF, rate limits, validation, error shapes, admin role enforcement |
| **Browser e2e** (planned) | Playwright | Logon, a customer sale, the cafe chat, reconnect after the socket drops, mobile viewport |
| **Simulation** | Bot players driving the API | A week of play: no exceptions, a plausible economy |

## Fidelity method

Wherever the original's behavior is ambiguous, the test encodes **what the C++ actually does** (cite `file.cpp`) and not what the help text says. Intentional changes are listed in `GAMEPLAY.MD` §14, each with a test that asserts the new behavior.

## Regression rule

A regression test counts only once it has been **seen failing**. After fixing a bug, revert the fix (or stub the value), confirm the test goes red, then restore the fix. Prefer tests that assert an invariant over tests that walk a happy path.
