# Production Supabase migration runbook

## Safety model

- This workflow is manual-only; it never runs on push, pull request, or deploy.
- Both operations use the GitHub Environment named `production`.
- `preview` links to the production project, prints migration history, and runs `supabase db push --dry-run`. It does not apply SQL or alter migration history.
- `apply` requires the exact confirmation text `APPLY`. Configure required reviewers on the GitHub `production` environment before using it.
- Migration history repair is opt-in. Only versions explicitly entered in `verified_applied_versions` are marked applied. The workflow verifies each version has exactly one matching migration file.
- After repair, the workflow applies the remaining migrations in timestamp order and prints the resulting history.

## Required GitHub Environment secrets

Create these secrets under **Settings → Environments → production**:

- `SUPABASE_ACCESS_TOKEN`: Supabase personal access token.
- `SUPABASE_DB_PASSWORD`: production database password.

The project reference is pinned in the workflow to `excrhbvkvbgjkzuwbvzc`; secrets are never written to repository files.

## Required environment protection

In **Settings → Environments → production**, configure at least one required reviewer. Restrict deployment branches to `main` and the dedicated migration workflow branch/PR as appropriate. Do not allow self-approval if your GitHub plan and team setup support that restriction.

## Operating procedure

1. Run `Supabase Production Migration` with `operation=preview` and `verified_applied_versions=NONE`.
2. Review the complete migration list and dry-run output. The production project has existing data and previously showed migration-history drift; do not assume every missing version is safe to repair.
3. For each migration missing from remote history, compare its SQL effects with the live schema and function/privilege state. Only versions proven already applied in full may be supplied as a comma-separated list. Never mark a feature migration as applied merely because some of its objects exist.
4. Run preview again after deciding the exact repair list.
5. Only after the list is independently verified, run `operation=apply`, enter that exact list (or `NONE`), and type `APPLY`. GitHub Environment approval must also be granted.
6. Review the apply logs and final migration history. If any migration fails, stop; do not repeatedly rerun or manually edit `supabase_migrations.schema_migrations`.

## Important

The workflow does not perform schema introspection to prove a migration's effects. The operator is responsible for verifying every version supplied for history repair. `migration repair` changes migration tracking only; it does not execute the migration SQL. Pending migrations are executed by `db push`. No production migration is run by creating or merging this PR.
