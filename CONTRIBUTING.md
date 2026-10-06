# Contributing

Read [AGENTS.md](AGENTS.md) first. It is the operating agreement every change in this
repository follows: test-driven development, one ticket per change, the smallest solution
that actually works, and hard product rules (local-first, no telemetry, site access granted
per origin only).

## How work is organized

Work is tracked as tickets in [docs/TICKETS.md](docs/TICKETS.md). To contribute:

1. Pick an unchecked ticket whose `Depends on` entries are all checked.
2. Implement exactly what it says — its acceptance criteria are the specification, and its
   tests are written before the code they cover.
3. Check the ticket's box in the same commit that implements it.
4. Anything you notice along the way that is out of scope becomes a new `CS-xxx` entry at
   the bottom of TICKETS.md, not a drive-by fix.

## Local checks

Every change must leave all three of these clean:

```sh
pnpm install   # once
pnpm lint      # prettier + oxlint
pnpm check     # svelte-check: TypeScript over the whole project, .svelte files included
pnpm test      # vitest
pnpm build     # wxt build
```

`pnpm check` is the one that sees the views. `pnpm build` compiles them without type-checking
props, so a prop renamed in one component and not the other builds clean and breaks at runtime;
`pnpm check` is what fails.

## Pull requests

- One ticket per pull request.
- Conventional Commits messages, subject at most 50 characters, prefixed with the ticket id,
  for example `feat(queue): CS-013 retry with backoff`.
- A pull request must never grant broader site access than
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) section 10 allows: no static
  `content_scripts`, no default host permissions.

## Adding a site connector

Connectors are small by design — most are a handful of selector overrides over the generic
connectors described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) section 4.
The dedicated authoring guide and template live in [docs/CONNECTORS.md](docs/CONNECTORS.md). Follow
that guide to add a new connector, and do not skip its registration step: a connector module that
`src/connectors/index.ts` does not import compiles, passes its own tests, and never runs on a page.
