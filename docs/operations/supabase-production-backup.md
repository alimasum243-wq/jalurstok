# Supabase Production Database Backup

This workflow creates a weekly, encrypted PostgreSQL custom-format dump of the JalurStok **Production** database. It can also be started manually from GitHub Actions.

## Workflow behavior

- Schedule: every Monday at 02:00 UTC (09:00 WIB).
- Manual: Actions → Supabase Production Backup → Run workflow. Select the confirmation checkbox.
- Database client: PostgreSQL 17 (pg_dump from the official PostgreSQL container image).
- Connection: Supabase Production Session Pooler, transaction/session pooler endpoint on port 5432, using the Production project database role.
- Encryption: GnuPG symmetric encryption using AES-256.
- Artifact: encrypted .dump.gpg only; retained for 30 days.
- No plaintext dump file is created. pg_dump streams its custom-format output directly to GnuPG; verification decrypts to a pipe consumed by pg_restore --list.
- The workflow runs on GitHub-hosted runners and does not require a paid backup service while the repository and Actions usage remain within GitHub Free quotas.
- The backup job references the GitHub Actions Environment named production.

The workflow is restricted to main. It performs a database dump/read and does not execute SQL migrations, DDL, DML, deletes, or restore operations. PostgreSQL may acquire normal read locks while dumping.

**Environment approval status: not verified.** The repository's required-reviewer/protection settings for the production environment have not been confirmed. If required reviewers are configured, scheduled runs can pause awaiting approval rather than completing unattended. Verify Settings → Environments → production before relying on the weekly schedule.

## Required GitHub Actions secrets

Open repository Settings → Secrets and variables → Actions → New repository secret. Add these two secrets; **do not send either value in chat or commit them to the repository**.

| Secret | Value |
| --- | --- |
| SUPABASE_DB_PASSWORD | The database password for the JalurStok Production project. The workflow passes it to libpq as PGPASSWORD; it is not embedded in a connection URI or command-line argument. |
| BACKUP_ENCRYPTION_PASSPHRASE | A long, random encryption passphrase. Generate locally, for example with openssl rand -base64 48. Store it in a password manager as well as GitHub Secrets. |

The Session Pooler connection settings are defined in the workflow from the supplied Production connection string:

| Setting | Value |
| --- | --- |
| Host | aws-1-ap-northeast-1.pooler.supabase.com |
| Port | 5432 |
| User | postgres.excrhbvkvbgjkzuwbvzc |
| Database | postgres |
| SSL | Required |

Do not add the password to the workflow, repository variables, logs, or issue comments. The workflow expects the existing repository secret SUPABASE_DB_PASSWORD to be populated.

**Important:** the workflow issues only pg_dump read operations. However, the database role may be privileged (often postgres), because a complete dump must read objects across schemas and bypass row-level security filtering. Protect this secret as a Production credential. The workflow does not issue writes, but the credential is not made read-only merely by using pg_dump.

## Run and verify a backup

1. Merge this workflow before expecting the scheduled/manual workflow to be available on main.
2. Confirm the two secrets above exist in repository Actions secrets.
3. Verify the production environment protection settings. Approval requirements are currently unverified; required reviewers can pause scheduled runs.
4. Open the Actions tab and run **Supabase Production Backup** manually. Tick the Production confirmation checkbox.
5. Open the successful run and check Artifacts. The artifact name begins with jalurstok-production-db- and the file ends in .dump.gpg.
6. Download the artifact and keep the passphrase separately. Artifact retention is 30 days; download and move important backups to a separate encrypted/off-site location if a longer retention period is required.

A successful run also decrypts the archive in a pipe and checks its PostgreSQL archive directory before uploading. It does not perform a full database restore.

## Restore test into a new, empty database

**Never use the Production or Staging database as the restore target.** Use a disposable PostgreSQL 17 database/project with enough disk space. The destination must be empty. For the closest compatibility, use a disposable Supabase project with a compatible PostgreSQL major version and required extensions available.

The database dump does not include Supabase Storage object files. Those objects require a separate Storage backup. PostgreSQL cluster-wide roles and other cluster globals are also not included by pg_dump; this archive is a database-level backup. The archive retains database object ownership and ACL metadata. The example restore uses --no-owner and --no-acl so the test can load objects under the target administrator; remove those two restore flags only when the target has matching roles and you explicitly want to test grants/ownership.

### 1. Prepare the target

Install Docker, GnuPG, and a PostgreSQL 17 client if you also want to run the validation query locally. Create a brand-new empty database on the disposable target and set its connection URI in your local shell:

~~~bash
export RESTORE_DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/EMPTY_DATABASE?sslmode=require'
~~~

The database must exist and contain no application objects. Do not point this variable at Production or Staging.

### 2. Download the encrypted artifact and decrypt directly into pg_restore

Set the passphrase without placing it in shell history:

~~~bash
read -rsp "Backup passphrase: " BACKUP_ENCRYPTION_PASSPHRASE
export BACKUP_ENCRYPTION_PASSPHRASE
printf '\\n'
~~~

Run the restore. Replace the artifact filename with the downloaded .dump.gpg filename:

~~~bash
BACKUP_FILE='./jalurstok-production-YYYYMMDDTHHmmssZ.dump.gpg'

gpg --batch --no-tty --pinentry-mode loopback \\
  --passphrase-fd 3 --decrypt "$BACKUP_FILE" \\
  3<<<"$BACKUP_ENCRYPTION_PASSPHRASE" \\
  | docker run --rm -i \\
      --env RESTORE_DATABASE_URL \\
      postgres:17-bookworm \\
      sh -euc 'pg_restore --exit-on-error --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL"'
~~~

The decrypted dump is streamed into pg_restore; it is not saved as a plaintext file. A non-zero exit code means the restore failed and must be investigated before treating the backup as recoverable.

### 3. Validate the restored database

Use a PostgreSQL 17 client:

~~~bash
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 \\
  -c "SELECT current_database(), current_setting('server_version');"

psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 \\
  -c "SELECT to_regclass('public.tenants') AS tenants_table;"
~~~

Then inspect important application tables and compare expected schema/data with the source. A successful pg_restore is a restore test, but it is not a substitute for application-level checks (RLS, roles, Auth behavior, extensions, and application queries).

### 4. Clean up

After validation, drop the disposable test database/project using its own administration tools. Clear the passphrase from the shell:

~~~bash
unset BACKUP_ENCRYPTION_PASSPHRASE RESTORE_DATABASE_URL BACKUP_FILE
~~~

## Encryption key handling and retention

- Keep the passphrase in a password manager independent of GitHub.
- If the passphrase is lost, existing artifacts cannot be decrypted.
- If rotating the passphrase, retain the old passphrase securely until every artifact encrypted with it has expired or been re-encrypted.
- GitHub artifact retention is 30 days in this workflow. GitHub storage and Actions minute quotas still apply; this workflow does not provide unlimited or indefinite storage.
