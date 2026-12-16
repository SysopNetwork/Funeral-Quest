# Building

## Requirements

- Node.js 22 or newer (developed on 26)
- MariaDB 10.11 or newer, for migrations, the seeder and the server. Unit tests don't need a database.
- The original reference clone, for the content seeder and the table tests:

```sh
git clone https://github.com/SethRobinson/FuneralQuest.git REFERENCE/FuneralQuest
git -C REFERENCE/FuneralQuest checkout 17dcdb4
```

## Commands

| Task | Command |
|---|---|
| Install dependencies | `npm install` |
| Type-check | `npm run typecheck` |
| Run all tests | `npm test` |
| Run one test file | `npx vitest run TESTS/unit/rng.test.ts` |
| Run tests matching a name | `npx vitest run -t "yesNo"` |
| Watch mode | `npm run test:watch` |
| Dev server (auto-reload) | `npm run dev` (needs `.env`) |
| Client dev server (hot reload; proxies the API to `npm run dev`) | `npm run dev:client`, then open http://localhost:5173 |
| Admin panel dev server (hot reload; proxies the admin API to `npm run dev`) | `npm run dev:admin`, then open http://localhost:5174/admin/ |
| Admin panel without a database (in-memory sample town; build first) | `npx tsx TOOLS/admin-sandbox.ts`, then http://127.0.0.1:3999/admin/ (test logins in `BUILD/tmp/admin-sandbox.txt`) |
| Create an admin account | `npm run admin:create -- <username> [owner\|admin\|moderator]` (compiled: `npm run db:admin-create -- …`) |
| Compile server, client, admin panel and art to `BUILD/out/` | `npm run build` |
| Re-extract the logo and town map from the original interface movie | `npx tsx TOOLS/assets/ui-art.ts` (Java + FFDec) |
| Run the compiled server | `npm start` |
| Migrate the database to latest | `npm run migrate` |
| Roll back one migration | `npm run migrate -- down` |
| Seed defaults and original content | `npm run seed:content` (optional: `-- --source <dist dir>`) |
| Regenerate the art from the original Flash movies | `npm run assets:convert` (optional: `-- --only <name>`). Needs Java and FFDec; see below |
| Migrate / seed from the compiled build (production; no dev tools needed) | `npm run db:migrate`, `npm run db:seed -- --source <dir with the original .txt tables>` |

`.env` lives in the project root; copy it from `SRC/config/.env.example`.

## Regenerating the art (optional)

The converted art in `SRC/assets/` is committed, so this step is only needed to change the conversion. It needs:
- Java 11 or newer.
- JPEXS FFDec 26.4.0 (GPL; a build tool only, never shipped). Unzip `ffdec_26.4.0.zip` from https://github.com/jindrapetrik/jpexs-decompiler/releases/tag/version26.4.0 into `BUILD/tools/ffdec-26.4.0/app/` (gitignored), and check its SHA-256 against the digest on the release page.
- The reference clone (above).

## Conventions

- All development happens in `SRC/`. `DIST/` only holds tested, versioned packages (`DIST/funeral-quest-vX.Y.Z/`), and a known-good release is never overwritten.
- Releases use semver starting at **v1.0.0**. A version is never rebuilt once shared; bump it instead. `SRC/server/build-info.ts` names the running build in the startup log and in `/api/health`.
- **Build stamps:** each source file's first line is the comment `YY.MM.DD.X HH:MMAM/PM`, refreshed whenever that file is edited.
- **The release checklist:** build, test, verify the production config, strip dev-only files, package into `DIST/`, update `CHANGELOG.MD` and the docs.
- **A regression test counts only once it has been seen failing:** revert the fix, watch the test go red, restore the fix.
