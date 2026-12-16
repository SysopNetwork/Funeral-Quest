// 26.12.15.3 06:48PM
/**
 * Admin two-factor login, and audit rows that keep the admin's name.
 *
 * - admin_users.totp_secret holds the encrypted secret (`v1.<iv>.<tag>.<ct>`), so it is widened.
 *   A secret with totp_enabled = FALSE is a set-up that hasn't been confirmed with a code yet.
 * - totp_last_step: the last 30-second step a code was accepted for; older or equal steps are
 *   refused, so a code seen over someone's shoulder can't be used again.
 * - recovery_codes: JSON array of SHA-256 hashes of the unused one-use codes.
 * - admin_audit_log.admin_name: the admin's username at the time, so the log still says who did
 *   what after an admin account is deleted. Existing rows are filled in from admin_users.
 */
import { type Kysely, sql } from 'kysely';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  await sql.raw(`ALTER TABLE admin_users
    MODIFY totp_secret VARCHAR(255) NULL,
    ADD COLUMN totp_enabled BOOLEAN NOT NULL DEFAULT FALSE AFTER totp_secret,
    ADD COLUMN totp_last_step BIGINT NULL AFTER totp_enabled,
    ADD COLUMN recovery_codes JSON NULL AFTER totp_last_step`).execute(db);
  await sql.raw('ALTER TABLE admin_audit_log ADD COLUMN admin_name VARCHAR(40) NULL AFTER admin_id').execute(db);
  await sql.raw('UPDATE admin_audit_log l JOIN admin_users a ON a.id = l.admin_id SET l.admin_name = a.username').execute(db);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  await sql.raw('ALTER TABLE admin_audit_log DROP COLUMN admin_name').execute(db);
  await sql.raw(`ALTER TABLE admin_users
    DROP COLUMN recovery_codes, DROP COLUMN totp_last_step, DROP COLUMN totp_enabled,
    MODIFY totp_secret VARCHAR(64) NULL`).execute(db);
}
