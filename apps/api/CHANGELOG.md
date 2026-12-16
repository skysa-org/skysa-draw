# @skysa/draw-api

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
