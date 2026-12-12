## What and why

<!-- One or two sentences. Link the issue if there is one. -->

## Checklist

- [ ] Tests added or updated (unit, type tests, e2e where browser behaviour is involved)
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:types` and `pnpm build` pass locally
- [ ] A changeset is included (`pnpm changeset`), or this change does not affect the published package
- [ ] New or changed issue codes are in the `IssueCode` union, the hint table, `docs/06` and a hint test
- [ ] `pnpm api:update` was run and the `etc/*.api.md` changes are intended, or the public API did not change
- [ ] New public API has TSDoc with an `@example` and a type test
