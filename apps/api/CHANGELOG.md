# @skysa/draw-api

## 0.5.0

### Patch Changes

- @skysa/draw-core@0.5.0

## 0.4.0

### Patch Changes

- 4d5f259: Every kit package at 1.2.0.
  The sync engine counts no attempt for a request it aborted, a refusal from the server stays in the sync status until a token is had again, and the change relay stops asking for a ticket where it cannot be reached from the page, falling back to polling.
  The web app takes its timers and `useLatest` from `@skysa/client`, and the kit's lint now refuses an effect or a timer outside the modules `docs/decisions/0011-hardening.md` names, with what is left counted in `eslint-suppressions.json`; nothing you see or do changes.
- b1158c3: The kit is at 1.2.1, whose effects rule counts each use of an effect: the baseline holds the same effects, now 31, one for each.
- Updated dependencies [4d5f259]
- Updated dependencies [b1158c3]
- Updated dependencies [9419046]
- Updated dependencies [75a3526]
  - @skysa/draw-core@0.4.0

## 0.3.0

### Patch Changes

- 3f2205a: The server runs on a Hono without its six recent advisories, and the server and app validate with a Zod that cannot be made to exhaust memory on an oversized collection; the build's glob and the lint's minimatch are their patched versions too.
- Updated dependencies [af7fc0b]
- Updated dependencies [e9f6b72]
  - @skysa/draw-core@0.3.0

## 0.2.0

### Minor Changes

- d38c96b: The server is the shared kit's `@skysa/server` 1.1.0 (skysa-notes' record 0018, step 4): `apps/api` keeps the Worker entry, and `@skysa/draw-api` and `@skysa/draw-api/relay` offer the server's names as before.
  The D1 migrations are the kit's, which `wrangler.toml` now finds at `node_modules/@skysa/server/migrations`.
  A database made by 0.1.0 is reset onto them rather than migrated: `docs/self-hosting.md`, "A database from 0.1.0", gives the two commands.
  Every device then connects again; no drawing is in the database.
  `AUTH_MODE` and `WEBDAV_ALLOW_PRIVATE` are no longer read: the Worker boots and asks for either to be removed, and `AUTH_MODE=account-first` is still refused.
  `pnpm db:generate` is gone with drizzle-kit, since the schema is the kit's.

### Patch Changes

- ee7b8f1: The month's dependency updates, among them DOMPurify 3.5.1, React 19.3.1, Vite 8.4, Wrangler 4.173 and jsdom 31; the oldest Node the workspace runs on is now 22.22.2, as jsdom 31 asks.
- Updated dependencies [6b71621]
- Updated dependencies [167f6d5]
- Updated dependencies [5953894]
- Updated dependencies [928eb4a]
- Updated dependencies [40fbf80]
- Updated dependencies [5953894]
  - @skysa/draw-core@0.2.0
