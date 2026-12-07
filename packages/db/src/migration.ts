// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * A precondition checked against information_schema (or a probe query) before
 * a guarded migration step runs. Every guard of a step must hold.
 */
export type MigrationGuard =
  | { kind: 'columnExists' | 'columnMissing'; table: string; column: string }
  | { kind: 'tableExists' | 'tableMissing'; table: string }
  | { kind: 'constraintExists' | 'constraintMissing'; table: string; constraint: string }
  | { kind: 'indexExists' | 'indexMissing'; table: string; index: string }
  /** FK exists and its ON DELETE rule differs from deleteRule (e.g. 'RESTRICT'). */
  | { kind: 'fkDeleteRuleIsNot'; table: string; constraint: string; deleteRule: string }
  /** Probe query returns no rows. */
  | { kind: 'noRows'; sql: string }
  /** Column exists and its collation differs from collation (e.g. 'utf8mb4_bin'). */
  | { kind: 'columnCollationIsNot'; table: string; column: string; collation: string }

/**
 * A migration step is either a plain SQL string (always executed, must be
 * idempotent by itself via IF [NOT] EXISTS / INSERT IGNORE / CREATE OR REPLACE)
 * or a guarded step that runs only when all its guards hold:
 *
 * - `onlyIfColumnExists` — run only while the legacy column is still present.
 *   Used for one-time schema-evolution steps so they become true no-ops once
 *   applied, instead of relying on error suppression.
 * - `skipIfRowsExist` — skip (with a warning) when the probe query returns at
 *   least one row. Used to avoid creating a unique index over duplicate data.
 * - `when` — any further information_schema guards (constraint/index/table/
 *   column existence, FK delete rule).
 * - `logAffected` — a data-repair step: when it changes rows, the runner logs
 *   this label with the number of affected rows.
 * - `nonFatal` — a best-effort data step derived from user data (the default
 *   business unit per client): if it fails, the runner logs the error and
 *   carries on, so bad legacy data cannot stop the API from starting.
 *   Schema changes, constant lookup seeds and data copies that precede a
 *   DROP COLUMN stay fatal; after migrating, the runner also checks that the
 *   REQUIRED_LOOKUP_CODES exist and refuses to start otherwise.
 *
 * A `task` step names a data migration the runner performs in code (for work
 * SQL cannot do, such as Unicode normalisation).
 *
 * Apart from `nonFatal` steps the runner never suppresses SQL errors: a
 * failing step aborts startup.
 */
export type MigrationTask = 'normalizeUserEmails'

export type MigrationStep =
  | string
  | {
      sql: string
      onlyIfColumnExists?: { table: string; column: string }
      skipIfRowsExist?: string
      when?: MigrationGuard[]
      logAffected?: string
      nonFatal?: boolean
    }
  | { task: MigrationTask }

/** Wrap a best-effort data step so a failure is logged instead of stopping startup. */
const seed = (sql: string): MigrationStep => ({ sql, nonFatal: true })

/**
 * Lookup codes the API relies on by name (workflow statuses, RACI letters,
 * agreement types, document formats). A database without any of them is a
 * broken install: the API refuses to start and names what is missing.
 */
export const REQUIRED_LOOKUP_CODES: ReadonlyArray<{ table: string; column: string; codes: readonly string[] }> = [
  { table: 'agreement_type', column: 'type_code', codes: ['SLA', 'OLA'] },
  { table: 'agreement_status', column: 'status_code', codes: ['DRAFT', 'UNDER_REVIEW', 'APPROVED', 'ACTIVE', 'REJECTED', 'RETIRED', 'SUPERSEDED'] },
  { table: 'approval_status', column: 'status_code', codes: ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED_FOR_REWORK'] },
  { table: 'raci_role', column: 'role_code', codes: ['R', 'A', 'C', 'I'] },
  { table: 'document_format', column: 'format_code', codes: ['MARKDOWN', 'HTML', 'TEXT'] },
]

const fkMissing = (table: string, constraint: string): MigrationGuard[] => [
  { kind: 'constraintMissing', table, constraint },
]

export const migrationStatements: MigrationStep[] = [
  // ── Lookup tables ───────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS agreement_type (
    agreement_type_id INT AUTO_INCREMENT PRIMARY KEY,
    type_code VARCHAR(50) NOT NULL UNIQUE,
    type_name VARCHAR(100) NOT NULL UNIQUE,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_status (
    agreement_status_id INT AUTO_INCREMENT PRIMARY KEY,
    status_code VARCHAR(50) NOT NULL UNIQUE,
    status_name VARCHAR(100) NOT NULL UNIQUE,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS approval_status (
    approval_status_id INT AUTO_INCREMENT PRIMARY KEY,
    status_code VARCHAR(50) NOT NULL UNIQUE,
    status_name VARCHAR(100) NOT NULL UNIQUE,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS raci_role (
    raci_role_id INT AUTO_INCREMENT PRIMARY KEY,
    role_code VARCHAR(20) NOT NULL UNIQUE,
    role_name VARCHAR(50) NOT NULL UNIQUE,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS document_format (
    document_format_id INT AUTO_INCREMENT PRIMARY KEY,
    format_code VARCHAR(50) NOT NULL UNIQUE,
    format_name VARCHAR(100) NOT NULL UNIQUE,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS team_role (
    team_role_id INT AUTO_INCREMENT PRIMARY KEY,
    role_code VARCHAR(50) NOT NULL UNIQUE,
    role_name VARCHAR(100) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

  // ── Master data tables ──────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS client (
    client_id INT AUTO_INCREMENT PRIMARY KEY,
    client_name VARCHAR(255) NOT NULL,
    client_type VARCHAR(100) NULL,
    client_code VARCHAR(100) NOT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    client_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN client_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_client_code_active (client_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS client_area (
    client_area_id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    area_name VARCHAR(255) NOT NULL,
    area_type VARCHAR(100) NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_client_area_client FOREIGN KEY (client_id) REFERENCES client(client_id)
  )`,
  `CREATE TABLE IF NOT EXISTS internal_team (
    internal_team_id INT AUTO_INCREMENT PRIMARY KEY,
    team_name VARCHAR(255) NOT NULL,
    description TEXT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    team_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN team_name ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_internal_team_active (team_name_active)
  )`,
  `CREATE TABLE IF NOT EXISTS supplier (
    supplier_id INT AUTO_INCREMENT PRIMARY KEY,
    supplier_code VARCHAR(100) NOT NULL,
    supplier_name VARCHAR(255) NOT NULL,
    supplier_type VARCHAR(100) NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    supplier_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN supplier_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_supplier_code_active (supplier_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS service_category (
    service_category_id INT AUTO_INCREMENT PRIMARY KEY,
    category_code VARCHAR(100) NOT NULL,
    category_name VARCHAR(255) NOT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    category_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN category_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_service_category_code_active (category_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS service (
    service_id INT AUTO_INCREMENT PRIMARY KEY,
    service_category_id INT NULL,
    service_name VARCHAR(255) NOT NULL,
    service_description TEXT NULL,
    service_owner_team_id INT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    service_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN service_name ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_service_name_active (service_name_active),
    CONSTRAINT fk_service_category FOREIGN KEY (service_category_id) REFERENCES service_category(service_category_id),
    CONSTRAINT fk_service_owner_team FOREIGN KEY (service_owner_team_id) REFERENCES internal_team(internal_team_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_account (
    user_account_id INT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(255) NOT NULL,
    email_address VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    internal_team_id INT NULL,
    is_admin TINYINT(1) NOT NULL DEFAULT 0,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    email_address_active VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN email_address ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_user_email_active (email_address_active),
    CONSTRAINT fk_user_team FOREIGN KEY (internal_team_id) REFERENCES internal_team(internal_team_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement (
    agreement_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_type_id INT NOT NULL,
    agreement_code VARCHAR(100) NOT NULL,
    agreement_title VARCHAR(255) NOT NULL,
    client_id INT NULL,
    owning_team_id INT NULL,
    current_version_id INT NULL,
    created_by_user_id INT NOT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    agreement_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN agreement_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_agreement_code_active (agreement_code_active),
    CONSTRAINT fk_agreement_type FOREIGN KEY (agreement_type_id) REFERENCES agreement_type(agreement_type_id),
    CONSTRAINT fk_agreement_client FOREIGN KEY (client_id) REFERENCES client(client_id),
    CONSTRAINT fk_agreement_team FOREIGN KEY (owning_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_agreement_created_by FOREIGN KEY (created_by_user_id) REFERENCES user_account(user_account_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_version (
    agreement_version_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_id INT NOT NULL,
    version_number INT NOT NULL,
    agreement_status_id INT NOT NULL,
    version_title VARCHAR(255) NOT NULL,
    summary_of_changes TEXT NULL,
    document_body LONGTEXT NULL,
    document_format_id INT NOT NULL,
    effective_from_UTC DATE NULL,
    effective_to_UTC DATE NULL,
    review_due_date_UTC DATE NULL,
    approval_date_UTC DATETIME NULL,
    approved_by_team_id INT NULL,
    supersedes_version_id INT NULL,
    owner_team_id INT NULL,
    is_current TINYINT(1) NOT NULL DEFAULT 0,
    created_by_user_id INT NOT NULL,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_agreement_version (agreement_id, version_number),
    INDEX idx_agreement_version_current (agreement_id, is_current),
    CONSTRAINT fk_agreement_version_agreement FOREIGN KEY (agreement_id) REFERENCES agreement(agreement_id),
    CONSTRAINT fk_agreement_version_status FOREIGN KEY (agreement_status_id) REFERENCES agreement_status(agreement_status_id),
    CONSTRAINT fk_agreement_version_format FOREIGN KEY (document_format_id) REFERENCES document_format(document_format_id),
    CONSTRAINT fk_agreement_version_owner_team FOREIGN KEY (owner_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_agreement_version_approved_by_team FOREIGN KEY (approved_by_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_agreement_version_supersedes FOREIGN KEY (supersedes_version_id) REFERENCES agreement_version(agreement_version_id),
    CONSTRAINT fk_agreement_version_created_by FOREIGN KEY (created_by_user_id) REFERENCES user_account(user_account_id)
  )`,
  {
    sql: `ALTER TABLE agreement ADD CONSTRAINT fk_agreement_current_version FOREIGN KEY (current_version_id) REFERENCES agreement_version(agreement_version_id)`,
    when: fkMissing('agreement', 'fk_agreement_current_version'),
  },
  `CREATE TABLE IF NOT EXISTS agreement_service (
    agreement_version_id INT NOT NULL,
    service_id INT NOT NULL,
    PRIMARY KEY (agreement_version_id, service_id),
    CONSTRAINT fk_agreement_service_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_service_service FOREIGN KEY (service_id) REFERENCES service(service_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_party (
    agreement_party_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    party_type VARCHAR(30) NOT NULL,
    role_label VARCHAR(100) NOT NULL,
    client_id INT NULL,
    internal_team_id INT NULL,
    supplier_id INT NULL,
    notes TEXT NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_agreement_party_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_party_client FOREIGN KEY (client_id) REFERENCES client(client_id),
    CONSTRAINT fk_agreement_party_team FOREIGN KEY (internal_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_agreement_party_supplier FOREIGN KEY (supplier_id) REFERENCES supplier(supplier_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_raci (
    agreement_raci_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    raci_role_id INT NOT NULL,
    internal_team_id INT NULL,
    client_id INT NULL,
    supplier_id INT NULL,
    notes TEXT NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_agreement_raci_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_raci_role FOREIGN KEY (raci_role_id) REFERENCES raci_role(raci_role_id),
    CONSTRAINT fk_agreement_raci_team FOREIGN KEY (internal_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_agreement_raci_client FOREIGN KEY (client_id) REFERENCES client(client_id),
    CONSTRAINT fk_agreement_raci_supplier FOREIGN KEY (supplier_id) REFERENCES supplier(supplier_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_approval (
    agreement_approval_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    approver_user_id INT NOT NULL,
    approval_status_id INT NOT NULL,
    approval_comment TEXT NULL,
    actioned_at_UTC DATETIME NULL,
    voided_at_UTC DATETIME NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_agreement_approval_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_approval_user FOREIGN KEY (approver_user_id) REFERENCES user_account(user_account_id),
    CONSTRAINT fk_agreement_approval_status FOREIGN KEY (approval_status_id) REFERENCES approval_status(approval_status_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_review_schedule (
    agreement_review_schedule_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_id INT NOT NULL,
    review_frequency_months INT NOT NULL,
    next_review_date_UTC DATE NOT NULL,
    review_owner_team_id INT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_review_schedule_agreement FOREIGN KEY (agreement_id) REFERENCES agreement(agreement_id),
    CONSTRAINT fk_review_schedule_owner_team FOREIGN KEY (review_owner_team_id) REFERENCES internal_team(internal_team_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_attachment (
    agreement_attachment_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_path VARCHAR(1000) NOT NULL,
    mime_type VARCHAR(255) NULL,
    uploaded_by_user_id INT NOT NULL,
    uploaded_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_attachment_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_attachment_user FOREIGN KEY (uploaded_by_user_id) REFERENCES user_account(user_account_id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    audit_log_id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_type VARCHAR(100) NOT NULL,
    entity_id BIGINT NOT NULL,
    action_type VARCHAR(50) NOT NULL,
    old_data JSON NULL,
    new_data JSON NULL,
    changed_by_user_id INT NULL,
    changed_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_entity (entity_type, entity_id),
    CONSTRAINT fk_audit_user FOREIGN KEY (changed_by_user_id) REFERENCES user_account(user_account_id)
  )`,

  // ── Measure lookup tables ──────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS measure_category (
    measure_category_id INT AUTO_INCREMENT PRIMARY KEY,
    category_code VARCHAR(100) NOT NULL,
    category_name VARCHAR(255) NOT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    category_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN category_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_measure_category_code_active (category_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS measurement_unit (
    measurement_unit_id INT AUTO_INCREMENT PRIMARY KEY,
    unit_code VARCHAR(50) NOT NULL,
    unit_name VARCHAR(100) NOT NULL,
    unit_symbol VARCHAR(20) NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    unit_code_active VARCHAR(50) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN unit_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_measurement_unit_code_active (unit_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS measurement_frequency (
    measurement_frequency_id INT AUTO_INCREMENT PRIMARY KEY,
    frequency_code VARCHAR(50) NOT NULL,
    frequency_name VARCHAR(100) NOT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    frequency_code_active VARCHAR(50) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN frequency_code ELSE NULL END) STORED,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_measurement_frequency_code_active (frequency_code_active)
  )`,

  // ── Measures per agreement version ────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS agreement_measure (
    agreement_measure_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    measure_category_id INT NULL,
    measure_name VARCHAR(255) NOT NULL,
    measure_description TEXT NULL,
    measurement_unit_id INT NULL,
    target_value DECIMAL(18,4) NULL,
    threshold_value DECIMAL(18,4) NULL,
    formula LONGTEXT NULL,
    measurement_source TEXT NULL,
    measurement_frequency_id INT NULL,
    reporting_period VARCHAR(100) NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    measure_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN measure_name ELSE NULL END) STORED,
    INDEX idx_agreement_measure_version (agreement_version_id),
    UNIQUE KEY uq_measure_name_active_per_version (agreement_version_id, measure_name_active),
    CONSTRAINT fk_agreement_measure_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_measure_category FOREIGN KEY (measure_category_id) REFERENCES measure_category(measure_category_id),
    CONSTRAINT fk_agreement_measure_unit FOREIGN KEY (measurement_unit_id) REFERENCES measurement_unit(measurement_unit_id),
    CONSTRAINT fk_agreement_measure_frequency FOREIGN KEY (measurement_frequency_id) REFERENCES measurement_frequency(measurement_frequency_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_measure_raci (
    agreement_measure_raci_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_measure_id INT NOT NULL,
    raci_role_id INT NOT NULL,
    internal_team_id INT NULL,
    client_id INT NULL,
    supplier_id INT NULL,
    notes TEXT NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_measure_raci_measure FOREIGN KEY (agreement_measure_id) REFERENCES agreement_measure(agreement_measure_id) ON DELETE CASCADE,
    CONSTRAINT fk_measure_raci_role FOREIGN KEY (raci_role_id) REFERENCES raci_role(raci_role_id),
    CONSTRAINT fk_measure_raci_team FOREIGN KEY (internal_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_measure_raci_client FOREIGN KEY (client_id) REFERENCES client(client_id),
    CONSTRAINT fk_measure_raci_supplier FOREIGN KEY (supplier_id) REFERENCES supplier(supplier_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_measure_history (
    agreement_measure_history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
    agreement_measure_id INT NOT NULL,
    change_type VARCHAR(20) NOT NULL,
    snapshot JSON NOT NULL,
    changed_by_user_id INT NULL,
    changed_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_measure_history_measure (agreement_measure_id),
    CONSTRAINT fk_measure_history_measure FOREIGN KEY (agreement_measure_id) REFERENCES agreement_measure(agreement_measure_id) ON DELETE RESTRICT,
    CONSTRAINT fk_measure_history_user FOREIGN KEY (changed_by_user_id) REFERENCES user_account(user_account_id)
  )`,

  // ── Business unit + team role evolution tables ─────────────────────────────
  `CREATE TABLE IF NOT EXISTS business_unit (
    bu_id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    bu_name VARCHAR(200) NOT NULL,
    bu_code VARCHAR(50) NOT NULL,
    description TEXT NULL,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_bu_client FOREIGN KEY (client_id) REFERENCES client(client_id)
  )`,

  // ── Schema evolution: migrate old DBs to new client/supplier model ─────────
  // 1. Drop old FK constraints from referencing tables first
  `ALTER TABLE supplier DROP FOREIGN KEY IF EXISTS fk_supplier_organisation`,
  `ALTER TABLE agreement DROP FOREIGN KEY IF EXISTS fk_agreement_customer`,
  `ALTER TABLE agreement_party DROP FOREIGN KEY IF EXISTS fk_agreement_party_org`,
  `ALTER TABLE agreement_party DROP FOREIGN KEY IF EXISTS fk_agreement_party_customer`,
  `ALTER TABLE agreement_raci DROP FOREIGN KEY IF EXISTS fk_agreement_raci_org`,
  `ALTER TABLE agreement_raci DROP FOREIGN KEY IF EXISTS fk_agreement_raci_customer`,
  `ALTER TABLE agreement_measure_raci DROP FOREIGN KEY IF EXISTS fk_measure_raci_org`,
  `ALTER TABLE agreement_measure_raci DROP FOREIGN KEY IF EXISTS fk_measure_raci_customer`,
  // 2. Rename customer_id → client_id in all tables — only while the legacy
  //    column exists and the new one does not (never clobbers client_id).
  ...(['agreement', 'agreement_party', 'agreement_raci', 'agreement_measure_raci'] as const).map(
    (table): MigrationStep => ({
      sql: `ALTER TABLE ${table} CHANGE COLUMN customer_id client_id INT NULL`,
      when: [
        { kind: 'columnExists', table, column: 'customer_id' },
        { kind: 'columnMissing', table, column: 'client_id' },
      ],
    }),
  ),
  // 3. Drop old organisation_id columns
  `ALTER TABLE agreement_party DROP COLUMN IF EXISTS organisation_id`,
  `ALTER TABLE agreement_raci DROP COLUMN IF EXISTS organisation_id`,
  `ALTER TABLE agreement_measure_raci DROP COLUMN IF EXISTS organisation_id`,
  `ALTER TABLE supplier DROP COLUMN IF EXISTS organisation_id`,
  // 4. Add supplier_type if not yet present
  `ALTER TABLE supplier ADD COLUMN IF NOT EXISTS supplier_type VARCHAR(100) NULL`,
  // 5. Drop old tables (order matters — customer before organisation). Only
  //    dropped when empty: legacy rows are never discarded silently (archive-
  //    only policy); a non-empty legacy table is kept and logged for review.
  {
    sql: `DROP TABLE customer`,
    when: [{ kind: 'tableExists', table: 'customer' }],
    skipIfRowsExist: `SELECT 1 FROM customer LIMIT 1`,
  },
  {
    sql: `DROP TABLE organisation`,
    when: [{ kind: 'tableExists', table: 'organisation' }, { kind: 'tableMissing', table: 'customer' }],
    skipIfRowsExist: `SELECT 1 FROM organisation LIMIT 1`,
  },

  // ── Schema evolution: RACI & ownership redesign ───────────────────────────
  `INSERT IGNORE INTO team_role (role_code, role_name, sort_order) VALUES
    ('SNR_MANAGER', 'Snr Manager', 1),
    ('MANAGER', 'Manager', 2),
    ('TEAM_LEAD', 'Team Lead', 3),
    ('PRIMARY_ENGINEER', 'Primary Engineer', 4),
    ('SECONDARY_ENGINEER', 'Secondary Engineer', 5)`,

  // Add bu_id to internal_team (nullable; enforce via UI/API for new records)
  `ALTER TABLE internal_team ADD COLUMN IF NOT EXISTS bu_id INT NULL`,
  {
    sql: `ALTER TABLE internal_team ADD CONSTRAINT fk_team_bu FOREIGN KEY (bu_id) REFERENCES business_unit(bu_id)`,
    when: fkMissing('internal_team', 'fk_team_bu'),
  },

  // Add team_role_id to user_account
  `ALTER TABLE user_account ADD COLUMN IF NOT EXISTS team_role_id INT NULL`,
  {
    sql: `ALTER TABLE user_account ADD CONSTRAINT fk_user_team_role FOREIGN KEY (team_role_id) REFERENCES team_role(team_role_id)`,
    when: fkMissing('user_account', 'fk_user_team_role'),
  },

  // Migrate existing agreement_raci: copy user's team into internal_team_id where blank,
  // then drop the user column. Guarded so they never run once the column is gone.
  {
    sql: `UPDATE agreement_raci ar
            INNER JOIN user_account ua ON ua.user_account_id = ar.user_account_id
          SET ar.internal_team_id = COALESCE(ar.internal_team_id, ua.internal_team_id)
          WHERE ar.user_account_id IS NOT NULL`,
    onlyIfColumnExists: { table: 'agreement_raci', column: 'user_account_id' },
  },
  `ALTER TABLE agreement_raci DROP FOREIGN KEY IF EXISTS fk_agreement_raci_user`,
  `ALTER TABLE agreement_raci DROP COLUMN IF EXISTS user_account_id`,

  // Migrate existing agreement_measure_raci similarly
  {
    sql: `UPDATE agreement_measure_raci amr
            INNER JOIN user_account ua ON ua.user_account_id = amr.user_account_id
          SET amr.internal_team_id = COALESCE(amr.internal_team_id, ua.internal_team_id)
          WHERE amr.user_account_id IS NOT NULL`,
    onlyIfColumnExists: { table: 'agreement_measure_raci', column: 'user_account_id' },
  },
  `ALTER TABLE agreement_measure_raci DROP FOREIGN KEY IF EXISTS fk_measure_raci_user`,
  `ALTER TABLE agreement_measure_raci DROP COLUMN IF EXISTS user_account_id`,

  // agreement_version: rename owner_user_id → owner_team_id, approved_by_user_id → approved_by_team_id
  `ALTER TABLE agreement_version DROP FOREIGN KEY IF EXISTS fk_agreement_version_owner`,
  `ALTER TABLE agreement_version DROP FOREIGN KEY IF EXISTS fk_agreement_version_approved_by`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS owner_user_id owner_team_id INT NULL`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS approved_by_user_id approved_by_team_id INT NULL`,
  {
    sql: `ALTER TABLE agreement_version ADD CONSTRAINT fk_agreement_version_owner_team FOREIGN KEY (owner_team_id) REFERENCES internal_team(internal_team_id)`,
    when: fkMissing('agreement_version', 'fk_agreement_version_owner_team'),
  },
  {
    sql: `ALTER TABLE agreement_version ADD CONSTRAINT fk_agreement_version_approved_by_team FOREIGN KEY (approved_by_team_id) REFERENCES internal_team(internal_team_id)`,
    when: fkMissing('agreement_version', 'fk_agreement_version_approved_by_team'),
  },

  // agreement_review_schedule: rename review_owner_user_id → review_owner_team_id
  `ALTER TABLE agreement_review_schedule DROP FOREIGN KEY IF EXISTS fk_review_schedule_owner`,
  `ALTER TABLE agreement_review_schedule CHANGE COLUMN IF EXISTS review_owner_user_id review_owner_team_id INT NULL`,
  {
    sql: `ALTER TABLE agreement_review_schedule ADD CONSTRAINT fk_review_schedule_owner_team FOREIGN KEY (review_owner_team_id) REFERENCES internal_team(internal_team_id)`,
    when: fkMissing('agreement_review_schedule', 'fk_review_schedule_owner_team'),
  },

  // ── Schema evolution: *_UTC datetime column naming standard ───────────────
  // Tables whose archived_at feeds a STORED generated column must drop the
  // generated column first (MariaDB refuses to rename a column a generated
  // column depends on), rename, then re-add the generated column + its unique
  // index. The whole sequence is guarded on the legacy column so it is a
  // no-op on fresh databases and on every run after the rename.

  // client
  { sql: `ALTER TABLE client DROP COLUMN IF EXISTS client_code_active`, onlyIfColumnExists: { table: 'client', column: 'archived_at' } },
  { sql: `ALTER TABLE client CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'client', column: 'archived_at' } },
  `ALTER TABLE client ADD COLUMN IF NOT EXISTS client_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN client_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_client_code_active ON client (client_code_active)`,
  `ALTER TABLE client CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE client CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // internal_team
  { sql: `ALTER TABLE internal_team DROP COLUMN IF EXISTS team_name_active`, onlyIfColumnExists: { table: 'internal_team', column: 'archived_at' } },
  { sql: `ALTER TABLE internal_team CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'internal_team', column: 'archived_at' } },
  `ALTER TABLE internal_team ADD COLUMN IF NOT EXISTS team_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN team_name ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_internal_team_active ON internal_team (team_name_active)`,
  `ALTER TABLE internal_team CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE internal_team CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // supplier
  { sql: `ALTER TABLE supplier DROP COLUMN IF EXISTS supplier_code_active`, onlyIfColumnExists: { table: 'supplier', column: 'archived_at' } },
  { sql: `ALTER TABLE supplier CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'supplier', column: 'archived_at' } },
  `ALTER TABLE supplier ADD COLUMN IF NOT EXISTS supplier_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN supplier_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_code_active ON supplier (supplier_code_active)`,
  `ALTER TABLE supplier CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE supplier CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // service_category
  { sql: `ALTER TABLE service_category DROP COLUMN IF EXISTS category_code_active`, onlyIfColumnExists: { table: 'service_category', column: 'archived_at' } },
  { sql: `ALTER TABLE service_category CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'service_category', column: 'archived_at' } },
  `ALTER TABLE service_category ADD COLUMN IF NOT EXISTS category_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN category_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_service_category_code_active ON service_category (category_code_active)`,
  `ALTER TABLE service_category CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE service_category CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // service
  { sql: `ALTER TABLE service DROP COLUMN IF EXISTS service_name_active`, onlyIfColumnExists: { table: 'service', column: 'archived_at' } },
  { sql: `ALTER TABLE service CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'service', column: 'archived_at' } },
  `ALTER TABLE service ADD COLUMN IF NOT EXISTS service_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN service_name ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_service_name_active ON service (service_name_active)`,
  `ALTER TABLE service CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE service CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // user_account
  { sql: `ALTER TABLE user_account DROP COLUMN IF EXISTS email_address_active`, onlyIfColumnExists: { table: 'user_account', column: 'archived_at' } },
  { sql: `ALTER TABLE user_account CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'user_account', column: 'archived_at' } },
  `ALTER TABLE user_account ADD COLUMN IF NOT EXISTS email_address_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN email_address ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_user_email_active ON user_account (email_address_active)`,
  `ALTER TABLE user_account CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE user_account CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
  // When the password last changed (UTC, millisecond precision), for audit.
  // NULL = never changed since the column was added.
  `ALTER TABLE user_account ADD COLUMN IF NOT EXISTS password_changed_UTC DATETIME(3) NULL`,
  // Session revocation: every password change increments token_version in the
  // same transaction, and a token is only accepted while it carries the
  // current value (claim `tv`).
  `ALTER TABLE user_account ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0`,

  // ── E-mail addresses: one canonical form, compared byte-for-byte ──────────
  // 1. The runner rewrites every stored address to trim + NFC + lower-case.
  //    It first checks that no two active accounts share a canonical address
  //    and stops startup with the clashing ids if they do (an admin must
  //    archive or rename one of them; nothing is merged silently).
  { task: 'normalizeUserEmails' },
  // 2. Switch email_address (and the generated active copy behind the unique
  //    key) from the accent/case-insensitive default collation to utf8mb4_bin,
  //    so "josé@x" and "jose@x" are different addresses. The generated column
  //    and its index are dropped and re-added; each step is guarded so a
  //    crash part-way is repaired on the next start.
  {
    sql: `DROP INDEX uq_user_email_active ON user_account`,
    when: [
      { kind: 'columnCollationIsNot', table: 'user_account', column: 'email_address_active', collation: 'utf8mb4_bin' },
      { kind: 'indexExists', table: 'user_account', index: 'uq_user_email_active' },
    ],
  },
  {
    sql: `ALTER TABLE user_account DROP COLUMN email_address_active`,
    when: [{ kind: 'columnCollationIsNot', table: 'user_account', column: 'email_address_active', collation: 'utf8mb4_bin' }],
  },
  {
    sql: `ALTER TABLE user_account MODIFY COLUMN email_address VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL`,
    when: [{ kind: 'columnCollationIsNot', table: 'user_account', column: 'email_address', collation: 'utf8mb4_bin' }],
  },
  `ALTER TABLE user_account ADD COLUMN IF NOT EXISTS email_address_active VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN email_address ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_user_email_active ON user_account (email_address_active)`,

  // agreement
  { sql: `ALTER TABLE agreement DROP COLUMN IF EXISTS agreement_code_active`, onlyIfColumnExists: { table: 'agreement', column: 'archived_at' } },
  { sql: `ALTER TABLE agreement CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'agreement', column: 'archived_at' } },
  `ALTER TABLE agreement ADD COLUMN IF NOT EXISTS agreement_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN agreement_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_agreement_code_active ON agreement (agreement_code_active)`,
  `ALTER TABLE agreement CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // measure_category
  { sql: `ALTER TABLE measure_category DROP COLUMN IF EXISTS category_code_active`, onlyIfColumnExists: { table: 'measure_category', column: 'archived_at' } },
  { sql: `ALTER TABLE measure_category CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'measure_category', column: 'archived_at' } },
  `ALTER TABLE measure_category ADD COLUMN IF NOT EXISTS category_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN category_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_measure_category_code_active ON measure_category (category_code_active)`,
  `ALTER TABLE measure_category CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE measure_category CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // measurement_unit
  { sql: `ALTER TABLE measurement_unit DROP COLUMN IF EXISTS unit_code_active`, onlyIfColumnExists: { table: 'measurement_unit', column: 'archived_at' } },
  { sql: `ALTER TABLE measurement_unit CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'measurement_unit', column: 'archived_at' } },
  `ALTER TABLE measurement_unit ADD COLUMN IF NOT EXISTS unit_code_active VARCHAR(50) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN unit_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_measurement_unit_code_active ON measurement_unit (unit_code_active)`,
  `ALTER TABLE measurement_unit CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE measurement_unit CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // measurement_frequency
  { sql: `ALTER TABLE measurement_frequency DROP COLUMN IF EXISTS frequency_code_active`, onlyIfColumnExists: { table: 'measurement_frequency', column: 'archived_at' } },
  { sql: `ALTER TABLE measurement_frequency CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`, onlyIfColumnExists: { table: 'measurement_frequency', column: 'archived_at' } },
  `ALTER TABLE measurement_frequency ADD COLUMN IF NOT EXISTS frequency_code_active VARCHAR(50) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN frequency_code ELSE NULL END) STORED`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_measurement_frequency_code_active ON measurement_frequency (frequency_code_active)`,
  `ALTER TABLE measurement_frequency CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE measurement_frequency CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,

  // Tables without generated-column dependencies — plain self-guarding renames
  `ALTER TABLE client_area CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`,
  `ALTER TABLE client_area CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE client_area CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
  `ALTER TABLE business_unit CHANGE COLUMN IF EXISTS archived_at archived_at_UTC DATETIME NULL`,
  `ALTER TABLE business_unit CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE business_unit CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_type CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_status CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE approval_status CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE raci_role CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE document_format CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE team_role CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS approval_date approval_date_UTC DATETIME NULL`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_party CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_raci CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_approval CHANGE COLUMN IF EXISTS actioned_at actioned_at_UTC DATETIME NULL`,
  `ALTER TABLE agreement_approval CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_review_schedule CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_attachment CHANGE COLUMN IF EXISTS uploaded_at uploaded_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE audit_log CHANGE COLUMN IF EXISTS changed_at changed_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_measure CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_measure CHANGE COLUMN IF EXISTS updated_at updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_measure_raci CHANGE COLUMN IF EXISTS created_at created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE agreement_measure_history CHANGE COLUMN IF EXISTS changed_at changed_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,

  // ── Approvals: void instead of delete ─────────────────────────────────────
  // A voided approval belongs to an earlier review round (resubmitted, withdrawn,
  // or content edited during review). It stays as history but no longer counts.
  `ALTER TABLE agreement_approval ADD COLUMN IF NOT EXISTS voided_at_UTC DATETIME NULL`,

  // ── Measures: archive instead of delete ───────────────────────────────────
  `ALTER TABLE agreement_measure ADD COLUMN IF NOT EXISTS archived_at_UTC DATETIME NULL`,
  `ALTER TABLE agreement_measure ADD COLUMN IF NOT EXISTS archived_reason VARCHAR(255) NULL`,
  `ALTER TABLE agreement_measure ADD COLUMN IF NOT EXISTS measure_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN measure_name ELSE NULL END) STORED`,
  // Unique active measure name per version (archived rows may repeat a name).
  // Before the index is created, duplicate active names (possible only when
  // neither unique key existed) are made unique: the lowest id keeps its name,
  // the others get a " (duplicate #<id>)" suffix. The runner logs the rows it
  // renamed. If duplicates still remain, creating the index fails and startup
  // stops (never skipped silently).
  {
    sql: `UPDATE agreement_measure am
      INNER JOIN (
        SELECT agreement_version_id, measure_name_active, MIN(agreement_measure_id) AS keep_id
          FROM agreement_measure
         WHERE measure_name_active IS NOT NULL
         GROUP BY agreement_version_id, measure_name_active
        HAVING COUNT(*) > 1
      ) dup ON dup.agreement_version_id = am.agreement_version_id
           AND dup.measure_name_active = am.measure_name_active
           AND am.agreement_measure_id <> dup.keep_id
      SET am.measure_name = CONCAT(LEFT(am.measure_name, 220), ' (duplicate #', am.agreement_measure_id, ')')`,
    when: [{ kind: 'indexMissing', table: 'agreement_measure', index: 'uq_measure_name_active_per_version' }],
    logAffected: 'renamed agreement_measure rows with duplicate active names per version',
  },
  {
    sql: `CREATE UNIQUE INDEX uq_measure_name_active_per_version ON agreement_measure (agreement_version_id, measure_name_active)`,
    when: [{ kind: 'indexMissing', table: 'agreement_measure', index: 'uq_measure_name_active_per_version' }],
  },
  // The old all-rows unique key would block re-creating an archived name.
  {
    sql: `DROP INDEX uq_measure_name_per_version ON agreement_measure`,
    when: [
      { kind: 'indexExists', table: 'agreement_measure', index: 'uq_measure_name_per_version' },
      { kind: 'indexExists', table: 'agreement_measure', index: 'uq_measure_name_active_per_version' },
    ],
  },
  // Measure history must survive its measure: CASCADE → RESTRICT. Two guarded
  // steps (drop only while the rule is still wrong, add only while missing),
  // so a crash between them is repaired on the next start.
  {
    sql: `ALTER TABLE agreement_measure_history DROP FOREIGN KEY fk_measure_history_measure`,
    when: [{ kind: 'fkDeleteRuleIsNot', table: 'agreement_measure_history', constraint: 'fk_measure_history_measure', deleteRule: 'RESTRICT' }],
  },
  {
    sql: `ALTER TABLE agreement_measure_history ADD CONSTRAINT fk_measure_history_measure FOREIGN KEY (agreement_measure_id) REFERENCES agreement_measure(agreement_measure_id) ON DELETE RESTRICT`,
    when: fkMissing('agreement_measure_history', 'fk_measure_history_measure'),
  },

  // ── Date-only columns get the *_UTC suffix (UTC calendar dates) ────────────
  // Renamed in place (data kept) only while the old column exists and the new
  // one does not; a no-op on fresh installs and on re-runs. Must run before the
  // views below, which reference the new names.
  ...([
    ['agreement_version', 'effective_from', 'effective_from_UTC'],
    ['agreement_version', 'effective_to', 'effective_to_UTC'],
    ['agreement_version', 'review_due_date', 'review_due_date_UTC'],
    ['agreement_review_schedule', 'next_review_date', 'next_review_date_UTC'],
  ] as const).map(
    ([table, oldColumn, newColumn]): MigrationStep => ({
      sql: `ALTER TABLE ${table} RENAME COLUMN ${oldColumn} TO ${newColumn}`,
      when: [
        { kind: 'columnExists', table, column: oldColumn },
        { kind: 'columnMissing', table, column: newColumn },
      ],
    }),
  ),

  // ── Review schedules: one active schedule per agreement ────────────────────
  // Deactivated rows stay as history; the generated column is NULL for them,
  // so the unique key only covers the active row.
  `ALTER TABLE agreement_review_schedule ADD COLUMN IF NOT EXISTS last_reviewed_date_UTC DATE NULL`,
  `ALTER TABLE agreement_review_schedule ADD COLUMN IF NOT EXISTS updated_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
  // Day of month the schedule lands on (1-31), so month-end clamping does not drift; NULL means the day of the next review date.
  `ALTER TABLE agreement_review_schedule ADD COLUMN IF NOT EXISTS review_anchor_day TINYINT NULL`,
  `ALTER TABLE agreement_review_schedule ADD COLUMN IF NOT EXISTS agreement_id_active INT GENERATED ALWAYS AS (CASE WHEN is_active = 1 THEN agreement_id ELSE NULL END) STORED`,
  {
    // Older duplicates (none expected) are deactivated so the key can be built; the newest stays active.
    sql: `UPDATE agreement_review_schedule rs
      INNER JOIN (
        SELECT agreement_id, MAX(agreement_review_schedule_id) AS keep_id
          FROM agreement_review_schedule
         WHERE is_active = 1
         GROUP BY agreement_id
        HAVING COUNT(*) > 1
      ) dup ON dup.agreement_id = rs.agreement_id AND rs.agreement_review_schedule_id <> dup.keep_id
      SET rs.is_active = 0
      WHERE rs.is_active = 1`,
    when: [{ kind: 'indexMissing', table: 'agreement_review_schedule', index: 'uq_review_schedule_active_agreement' }],
    logAffected: 'deactivated duplicate active review schedules',
  },
  {
    sql: `CREATE UNIQUE INDEX uq_review_schedule_active_agreement ON agreement_review_schedule (agreement_id_active)`,
    when: [{ kind: 'indexMissing', table: 'agreement_review_schedule', index: 'uq_review_schedule_active_agreement' }],
  },

  // ── KPI actuals: measured results per measure and period ───────────────────
  // NULL = automatic: the direction follows the threshold (below the target:
  // higher is better; above it: lower is better), otherwise higher is better.
  `ALTER TABLE agreement_measure ADD COLUMN IF NOT EXISTS higher_is_better TINYINT(1) NULL AFTER threshold_value`,
  // Results are never deleted, only archived. The generated column is NULL for
  // archived rows, so the unique key only covers active results; overlapping
  // (not just identical) periods are refused by the API under a measure lock.
  `CREATE TABLE IF NOT EXISTS agreement_measure_result (
    agreement_measure_result_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_measure_id INT NOT NULL,
    period_start_UTC DATE NOT NULL,
    period_end_UTC DATE NOT NULL,
    actual_value DECIMAL(18,4) NOT NULL,
    status_code VARCHAR(20) NOT NULL,
    notes VARCHAR(1000) NULL,
    recorded_by_user_id INT NOT NULL,
    created_at_UTC DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    archived_at_UTC DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    agreement_measure_id_active INT GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN agreement_measure_id ELSE NULL END) STORED,
    INDEX idx_measure_result_measure (agreement_measure_id, period_start_UTC),
    INDEX idx_measure_result_period_end (period_end_UTC),
    UNIQUE KEY uq_measure_result_active_period (agreement_measure_id_active, period_start_UTC, period_end_UTC),
    CONSTRAINT chk_measure_result_period CHECK (period_end_UTC >= period_start_UTC),
    CONSTRAINT chk_measure_result_status CHECK (status_code IN ('MET', 'AT_RISK', 'BREACHED', 'NO_TARGET')),
    CONSTRAINT fk_measure_result_measure FOREIGN KEY (agreement_measure_id) REFERENCES agreement_measure(agreement_measure_id) ON DELETE RESTRICT,
    CONSTRAINT fk_measure_result_user FOREIGN KEY (recorded_by_user_id) REFERENCES user_account(user_account_id)
  )`,

  // ── Attachments: content-addressed files on the attachments volume ─────────
  // The file itself lives at <sha256[0:2]>/<sha256> on the volume (file_path);
  // file_name is the sanitised display name only. Never deleted, only archived.
  // The generated column is NULL for archived rows, so the unique key refuses
  // the same file twice among a version's active attachments.
  `ALTER TABLE agreement_attachment ADD COLUMN IF NOT EXISTS size_bytes BIGINT UNSIGNED NULL AFTER mime_type`,
  `ALTER TABLE agreement_attachment ADD COLUMN IF NOT EXISTS sha256 VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER size_bytes`,
  `ALTER TABLE agreement_attachment ADD COLUMN IF NOT EXISTS archived_at_UTC DATETIME NULL`,
  `ALTER TABLE agreement_attachment ADD COLUMN IF NOT EXISTS archived_reason VARCHAR(255) NULL`,
  `ALTER TABLE agreement_attachment ADD COLUMN IF NOT EXISTS sha256_active VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin GENERATED ALWAYS AS (CASE WHEN archived_at_UTC IS NULL THEN sha256 ELSE NULL END) STORED`,
  {
    sql: `CREATE UNIQUE INDEX uq_attachment_active_sha256 ON agreement_attachment (agreement_version_id, sha256_active)`,
    when: [{ kind: 'indexMissing', table: 'agreement_attachment', index: 'uq_attachment_active_sha256' }],
  },
  // Attachments must survive their version: CASCADE → RESTRICT (same two-step
  // pattern as the measure history key above).
  {
    sql: `ALTER TABLE agreement_attachment DROP FOREIGN KEY fk_attachment_version`,
    when: [{ kind: 'fkDeleteRuleIsNot', table: 'agreement_attachment', constraint: 'fk_attachment_version', deleteRule: 'RESTRICT' }],
  },
  {
    sql: `ALTER TABLE agreement_attachment ADD CONSTRAINT fk_attachment_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE RESTRICT`,
    when: fkMissing('agreement_attachment', 'fk_attachment_version'),
  },

  // ── Views (always reference the *_UTC column names) ────────────────────────
  // Date-only view columns keep their historical output names
  // (effective_from, review_due_date) via aliases, so API JSON is unchanged.
  `CREATE OR REPLACE VIEW vw_current_agreements AS
    SELECT
      a.agreement_id,
      a.agreement_code,
      a.agreement_title,
      at.type_code AS agreement_type_code,
      cl.client_name AS client_name,
      it.team_name AS owning_team_name,
      av.agreement_version_id,
      av.version_number,
      av.version_title,
      st.status_code AS status_code,
      av.effective_from_UTC AS effective_from,
      COALESCE(rs.next_review_date_UTC, av.review_due_date_UTC) AS review_due_date,
      av.approval_date_UTC,
      av.created_at_UTC,
      av.updated_at_UTC
    FROM agreement a
    INNER JOIN agreement_type at ON at.agreement_type_id = a.agreement_type_id
    LEFT JOIN client cl ON cl.client_id = a.client_id
    LEFT JOIN internal_team it ON it.internal_team_id = a.owning_team_id
    LEFT JOIN agreement_version av ON av.agreement_version_id = a.current_version_id
    LEFT JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id
    LEFT JOIN agreement_review_schedule rs ON rs.agreement_id = a.agreement_id AND rs.is_active = 1
    WHERE a.archived_at_UTC IS NULL`,
  // Same rows as vw_current_agreements, archived ones included, plus the
  // archive columns (GET /agreements?includeArchived=true).
  `CREATE OR REPLACE VIEW vw_all_agreements AS
    SELECT
      a.agreement_id,
      a.agreement_code,
      a.agreement_title,
      at.type_code AS agreement_type_code,
      cl.client_name AS client_name,
      it.team_name AS owning_team_name,
      av.agreement_version_id,
      av.version_number,
      av.version_title,
      st.status_code AS status_code,
      av.effective_from_UTC AS effective_from,
      COALESCE(rs.next_review_date_UTC, av.review_due_date_UTC) AS review_due_date,
      av.approval_date_UTC,
      av.created_at_UTC,
      av.updated_at_UTC,
      a.archived_at_UTC,
      a.archived_reason
    FROM agreement a
    INNER JOIN agreement_type at ON at.agreement_type_id = a.agreement_type_id
    LEFT JOIN client cl ON cl.client_id = a.client_id
    LEFT JOIN internal_team it ON it.internal_team_id = a.owning_team_id
    LEFT JOIN agreement_version av ON av.agreement_version_id = a.current_version_id
    LEFT JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id
    LEFT JOIN agreement_review_schedule rs ON rs.agreement_id = a.agreement_id AND rs.is_active = 1`,
  // One row per agreement with an active review schedule (its next review
  // date) whose current version is live (ACTIVE or APPROVED), plus, for
  // agreements without a schedule, the review due date of each ACTIVE or
  // APPROVED version (the earlier behaviour). Nothing is due before a version
  // is live, with or without a schedule.
  `CREATE OR REPLACE VIEW vw_due_reviews AS
    SELECT
      a.agreement_id,
      a.agreement_code,
      a.agreement_title,
      cv.agreement_version_id,
      cv.version_number,
      rs.next_review_date_UTC AS review_due_date,
      DATEDIFF(rs.next_review_date_UTC, UTC_DATE()) AS days_until_review,
      'SCHEDULE' AS review_source,
      rs.review_frequency_months,
      rs.review_owner_team_id,
      it.team_name AS review_owner_team_name
    FROM agreement_review_schedule rs
    INNER JOIN agreement a ON a.agreement_id = rs.agreement_id
    LEFT JOIN agreement_version cv ON cv.agreement_version_id = a.current_version_id
    LEFT JOIN internal_team it ON it.internal_team_id = rs.review_owner_team_id
    INNER JOIN agreement_status cst ON cst.agreement_status_id = cv.agreement_status_id
    WHERE rs.is_active = 1
      AND cst.status_code IN ('ACTIVE', 'APPROVED')
      AND a.archived_at_UTC IS NULL
    UNION ALL
    SELECT
      a.agreement_id,
      a.agreement_code,
      a.agreement_title,
      av.agreement_version_id,
      av.version_number,
      av.review_due_date_UTC AS review_due_date,
      DATEDIFF(av.review_due_date_UTC, UTC_DATE()) AS days_until_review,
      'VERSION' AS review_source,
      NULL AS review_frequency_months,
      NULL AS review_owner_team_id,
      NULL AS review_owner_team_name
    FROM agreement_version av
    INNER JOIN agreement a ON a.agreement_id = av.agreement_id
    INNER JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id
    WHERE av.review_due_date_UTC IS NOT NULL
      AND st.status_code IN ('ACTIVE', 'APPROVED')
      AND a.archived_at_UTC IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM agreement_review_schedule rs2
         WHERE rs2.agreement_id = a.agreement_id AND rs2.is_active = 1
      )`,
  `CREATE OR REPLACE VIEW vw_pending_approvals AS
    SELECT
      aa.agreement_approval_id,
      aa.agreement_version_id,
      aa.approver_user_id,
      aps.status_code AS approval_status_code,
      a.agreement_id,
      a.agreement_code,
      av.version_number,
      av.version_title
    FROM agreement_approval aa
    INNER JOIN approval_status aps ON aps.approval_status_id = aa.approval_status_id
    INNER JOIN agreement_version av ON av.agreement_version_id = aa.agreement_version_id
    INNER JOIN agreement a ON a.agreement_id = av.agreement_id
    INNER JOIN agreement_status vst ON vst.agreement_status_id = av.agreement_status_id
    WHERE aps.status_code = 'PENDING'
      AND aa.voided_at_UTC IS NULL
      AND vst.status_code = 'UNDER_REVIEW'
      AND a.archived_at_UTC IS NULL`,
  `CREATE OR REPLACE VIEW vw_versions_missing_accountable AS
    SELECT av.agreement_version_id, av.agreement_id, av.version_number, av.version_title
    FROM agreement_version av
    INNER JOIN agreement a ON a.agreement_id = av.agreement_id AND a.archived_at_UTC IS NULL
    LEFT JOIN agreement_raci ar ON ar.agreement_version_id = av.agreement_version_id
    LEFT JOIN raci_role rr ON rr.raci_role_id = ar.raci_role_id AND rr.role_code = 'A'
    GROUP BY av.agreement_version_id, av.agreement_id, av.version_number, av.version_title
    HAVING COUNT(rr.raci_role_id) <> 1`,
  `CREATE OR REPLACE VIEW vw_version_history AS
    SELECT
      av.agreement_version_id,
      av.agreement_id,
      av.version_number,
      av.version_title,
      st.status_code,
      av.effective_from_UTC AS effective_from,
      av.approval_date_UTC,
      av.created_at_UTC,
      av.updated_at_UTC
    FROM agreement_version av
    INNER JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id`,
  `CREATE OR REPLACE VIEW vw_measures_missing_accountable AS
    SELECT am.agreement_measure_id, am.agreement_version_id, am.measure_name
    FROM agreement_measure am
    LEFT JOIN agreement_measure_raci amr ON amr.agreement_measure_id = am.agreement_measure_id
    LEFT JOIN raci_role rr ON rr.raci_role_id = amr.raci_role_id AND rr.role_code = 'A'
    WHERE am.archived_at_UTC IS NULL
    GROUP BY am.agreement_measure_id, am.agreement_version_id, am.measure_name
    HAVING COUNT(rr.raci_role_id) <> 1`,

  // ── Seed data ───────────────────────────────────────────────────────────────
  `INSERT IGNORE INTO agreement_type (type_code, type_name) VALUES
    ('SLA', 'Service Level Agreement'),
    ('OLA', 'Operational Level Agreement')`,
  `INSERT IGNORE INTO agreement_status (status_code, status_name) VALUES
    ('DRAFT', 'Draft'),
    ('UNDER_REVIEW', 'Under Review'),
    ('APPROVED', 'Approved'),
    ('ACTIVE', 'Active'),
    ('REJECTED', 'Rejected'),
    ('RETIRED', 'Retired'),
    ('SUPERSEDED', 'Superseded')`,
  `INSERT IGNORE INTO approval_status (status_code, status_name) VALUES
    ('PENDING', 'Pending'),
    ('APPROVED', 'Approved'),
    ('REJECTED', 'Rejected'),
    ('RETURNED_FOR_REWORK', 'Returned For Rework')`,
  `INSERT IGNORE INTO raci_role (role_code, role_name) VALUES
    ('R', 'Responsible'),
    ('A', 'Accountable'),
    ('C', 'Consulted'),
    ('I', 'Informed')`,
  `INSERT IGNORE INTO document_format (format_code, format_name) VALUES
    ('MARKDOWN', 'Markdown'),
    ('HTML', 'HTML'),
    ('TEXT', 'Plain Text')`,
  `INSERT IGNORE INTO measure_category (category_code, category_name) VALUES
    ('AVAILABILITY', 'Availability'),
    ('PERFORMANCE', 'Performance'),
    ('SECURITY', 'Security'),
    ('SUPPORT', 'Support'),
    ('COMPLIANCE', 'Compliance'),
    ('CAPACITY', 'Capacity')`,
  `INSERT IGNORE INTO measurement_unit (unit_code, unit_name, unit_symbol) VALUES
    ('PCT', 'Percentage', '%'),
    ('HRS', 'Hours', 'hrs'),
    ('MIN', 'Minutes', 'min'),
    ('SEC', 'Seconds', 'sec'),
    ('COUNT', 'Count', '#'),
    ('SCORE', 'Score', 'pts'),
    ('RATIO', 'Ratio', ':1')`,
  `INSERT IGNORE INTO measurement_frequency (frequency_code, frequency_name) VALUES
    ('REAL_TIME', 'Real-time'),
    ('DAILY', 'Daily'),
    ('WEEKLY', 'Weekly'),
    ('MONTHLY', 'Monthly'),
    ('QUARTERLY', 'Quarterly'),
    ('ANNUALLY', 'Annually')`,

  // Seed one default BU per active client (idempotent — only inserts if no BU for that client yet).
  // Values are cut to fit: bu_name is VARCHAR(200) and ' - Default BU' takes 13
  // characters, so at most 187 come from the (up to 255 character) client name;
  // bu_code is VARCHAR(50): 40 + '-default'.
  seed(`INSERT INTO business_unit (client_id, bu_name, bu_code)
    SELECT c.client_id,
           CONCAT(LEFT(c.client_name, 187), ' - Default BU'),
           CONCAT(SUBSTR(c.client_code, 1, 40), '-default')
    FROM client c
    WHERE c.archived_at_UTC IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM business_unit b WHERE b.client_id = c.client_id
      )`),
]
