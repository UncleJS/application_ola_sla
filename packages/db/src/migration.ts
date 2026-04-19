export const migrationStatements = [
  `CREATE TABLE IF NOT EXISTS agreement_type (
    agreement_type_id INT AUTO_INCREMENT PRIMARY KEY,
    type_code VARCHAR(50) NOT NULL UNIQUE,
    type_name VARCHAR(100) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_status (
    agreement_status_id INT AUTO_INCREMENT PRIMARY KEY,
    status_code VARCHAR(50) NOT NULL UNIQUE,
    status_name VARCHAR(100) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS approval_status (
    approval_status_id INT AUTO_INCREMENT PRIMARY KEY,
    status_code VARCHAR(50) NOT NULL UNIQUE,
    status_name VARCHAR(100) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS raci_role (
    raci_role_id INT AUTO_INCREMENT PRIMARY KEY,
    role_code VARCHAR(20) NOT NULL UNIQUE,
    role_name VARCHAR(50) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS document_format (
    document_format_id INT AUTO_INCREMENT PRIMARY KEY,
    format_code VARCHAR(50) NOT NULL UNIQUE,
    format_name VARCHAR(100) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS client (
    client_id INT AUTO_INCREMENT PRIMARY KEY,
    client_name VARCHAR(255) NOT NULL,
    client_type VARCHAR(100) NULL,
    client_code VARCHAR(100) NOT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    client_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN client_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_client_code_active (client_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS client_area (
    client_area_id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    area_name VARCHAR(255) NOT NULL,
    area_type VARCHAR(100) NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_client_area_client FOREIGN KEY (client_id) REFERENCES client(client_id)
  )`,
  `CREATE TABLE IF NOT EXISTS internal_team (
    internal_team_id INT AUTO_INCREMENT PRIMARY KEY,
    team_name VARCHAR(255) NOT NULL,
    description TEXT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    team_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN team_name ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_internal_team_active (team_name_active)
  )`,
  `CREATE TABLE IF NOT EXISTS supplier (
    supplier_id INT AUTO_INCREMENT PRIMARY KEY,
    supplier_code VARCHAR(100) NOT NULL,
    supplier_name VARCHAR(255) NOT NULL,
    supplier_type VARCHAR(100) NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    supplier_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN supplier_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_supplier_code_active (supplier_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS service_category (
    service_category_id INT AUTO_INCREMENT PRIMARY KEY,
    category_code VARCHAR(100) NOT NULL,
    category_name VARCHAR(255) NOT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    category_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN category_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_service_category_code_active (category_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS service (
    service_id INT AUTO_INCREMENT PRIMARY KEY,
    service_category_id INT NULL,
    service_name VARCHAR(255) NOT NULL,
    service_description TEXT NULL,
    service_owner_team_id INT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    service_name_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN service_name ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_service_name_active (service_name_active),
    CONSTRAINT fk_service_category FOREIGN KEY (service_category_id) REFERENCES service_category(service_category_id),
    CONSTRAINT fk_service_owner_team FOREIGN KEY (service_owner_team_id) REFERENCES internal_team(internal_team_id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_account (
    user_account_id INT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(255) NOT NULL,
    email_address VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    internal_team_id INT NULL,
    is_admin TINYINT(1) NOT NULL DEFAULT 0,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    email_address_active VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN email_address ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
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
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    agreement_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN agreement_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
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
    effective_from DATE NULL,
    effective_to DATE NULL,
    review_due_date DATE NULL,
    approval_date DATETIME NULL,
    approved_by_user_id INT NULL,
    supersedes_version_id INT NULL,
    owner_user_id INT NULL,
    is_current TINYINT(1) NOT NULL DEFAULT 0,
    created_by_user_id INT NOT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_agreement_version (agreement_id, version_number),
    INDEX idx_agreement_version_current (agreement_id, is_current),
    CONSTRAINT fk_agreement_version_agreement FOREIGN KEY (agreement_id) REFERENCES agreement(agreement_id),
    CONSTRAINT fk_agreement_version_status FOREIGN KEY (agreement_status_id) REFERENCES agreement_status(agreement_status_id),
    CONSTRAINT fk_agreement_version_format FOREIGN KEY (document_format_id) REFERENCES document_format(document_format_id),
    CONSTRAINT fk_agreement_version_owner FOREIGN KEY (owner_user_id) REFERENCES user_account(user_account_id),
    CONSTRAINT fk_agreement_version_approved_by FOREIGN KEY (approved_by_user_id) REFERENCES user_account(user_account_id),
    CONSTRAINT fk_agreement_version_supersedes FOREIGN KEY (supersedes_version_id) REFERENCES agreement_version(agreement_version_id),
    CONSTRAINT fk_agreement_version_created_by FOREIGN KEY (created_by_user_id) REFERENCES user_account(user_account_id)
  )`,
  `ALTER TABLE agreement ADD CONSTRAINT fk_agreement_current_version FOREIGN KEY (current_version_id) REFERENCES agreement_version(agreement_version_id)`,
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
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_agreement_party_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_party_client FOREIGN KEY (client_id) REFERENCES client(client_id),
    CONSTRAINT fk_agreement_party_team FOREIGN KEY (internal_team_id) REFERENCES internal_team(internal_team_id),
    CONSTRAINT fk_agreement_party_supplier FOREIGN KEY (supplier_id) REFERENCES supplier(supplier_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_raci (
    agreement_raci_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    raci_role_id INT NOT NULL,
    user_account_id INT NULL,
    internal_team_id INT NULL,
    client_id INT NULL,
    supplier_id INT NULL,
    notes TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_agreement_raci_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_raci_role FOREIGN KEY (raci_role_id) REFERENCES raci_role(raci_role_id),
    CONSTRAINT fk_agreement_raci_user FOREIGN KEY (user_account_id) REFERENCES user_account(user_account_id),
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
    actioned_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_agreement_approval_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_approval_user FOREIGN KEY (approver_user_id) REFERENCES user_account(user_account_id),
    CONSTRAINT fk_agreement_approval_status FOREIGN KEY (approval_status_id) REFERENCES approval_status(approval_status_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_review_schedule (
    agreement_review_schedule_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_id INT NOT NULL,
    review_frequency_months INT NOT NULL,
    next_review_date DATE NOT NULL,
    review_owner_user_id INT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_review_schedule_agreement FOREIGN KEY (agreement_id) REFERENCES agreement(agreement_id),
    CONSTRAINT fk_review_schedule_owner FOREIGN KEY (review_owner_user_id) REFERENCES user_account(user_account_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_attachment (
    agreement_attachment_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_version_id INT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_path VARCHAR(1000) NOT NULL,
    mime_type VARCHAR(255) NULL,
    uploaded_by_user_id INT NOT NULL,
    uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
    changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_entity (entity_type, entity_id),
    CONSTRAINT fk_audit_user FOREIGN KEY (changed_by_user_id) REFERENCES user_account(user_account_id)
  )`,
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
      av.effective_from,
      av.review_due_date,
      av.approval_date,
      av.created_at,
      av.updated_at
    FROM agreement a
    INNER JOIN agreement_type at ON at.agreement_type_id = a.agreement_type_id
    LEFT JOIN client cl ON cl.client_id = a.client_id
    LEFT JOIN internal_team it ON it.internal_team_id = a.owning_team_id
    LEFT JOIN agreement_version av ON av.agreement_version_id = a.current_version_id
    LEFT JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id
    WHERE a.archived_at IS NULL`,
  `CREATE OR REPLACE VIEW vw_due_reviews AS
    SELECT
      a.agreement_id,
      a.agreement_code,
      a.agreement_title,
      av.agreement_version_id,
      av.version_number,
      av.review_due_date,
      DATEDIFF(av.review_due_date, CURRENT_DATE()) AS days_until_review
    FROM agreement_version av
    INNER JOIN agreement a ON a.agreement_id = av.agreement_id
    INNER JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id
    WHERE av.review_due_date IS NOT NULL AND st.status_code IN ('ACTIVE', 'APPROVED')`,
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
    WHERE aps.status_code = 'PENDING'`,
  `CREATE OR REPLACE VIEW vw_versions_missing_accountable AS
    SELECT av.agreement_version_id, av.agreement_id, av.version_number, av.version_title
    FROM agreement_version av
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
      av.effective_from,
      av.approval_date,
      av.created_at,
      av.updated_at
    FROM agreement_version av
    INNER JOIN agreement_status st ON st.agreement_status_id = av.agreement_status_id`,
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

  // ── Measure lookup tables ──────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS measure_category (
    measure_category_id INT AUTO_INCREMENT PRIMARY KEY,
    category_code VARCHAR(100) NOT NULL,
    category_name VARCHAR(255) NOT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    category_code_active VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN category_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_measure_category_code_active (category_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS measurement_unit (
    measurement_unit_id INT AUTO_INCREMENT PRIMARY KEY,
    unit_code VARCHAR(50) NOT NULL,
    unit_name VARCHAR(100) NOT NULL,
    unit_symbol VARCHAR(20) NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    unit_code_active VARCHAR(50) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN unit_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_measurement_unit_code_active (unit_code_active)
  )`,
  `CREATE TABLE IF NOT EXISTS measurement_frequency (
    measurement_frequency_id INT AUTO_INCREMENT PRIMARY KEY,
    frequency_code VARCHAR(50) NOT NULL,
    frequency_name VARCHAR(100) NOT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    frequency_code_active VARCHAR(50) GENERATED ALWAYS AS (CASE WHEN archived_at IS NULL THEN frequency_code ELSE NULL END) STORED,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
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
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_agreement_measure_version (agreement_version_id),
    CONSTRAINT fk_agreement_measure_version FOREIGN KEY (agreement_version_id) REFERENCES agreement_version(agreement_version_id) ON DELETE CASCADE,
    CONSTRAINT fk_agreement_measure_category FOREIGN KEY (measure_category_id) REFERENCES measure_category(measure_category_id),
    CONSTRAINT fk_agreement_measure_unit FOREIGN KEY (measurement_unit_id) REFERENCES measurement_unit(measurement_unit_id),
    CONSTRAINT fk_agreement_measure_frequency FOREIGN KEY (measurement_frequency_id) REFERENCES measurement_frequency(measurement_frequency_id)
  )`,
  `CREATE TABLE IF NOT EXISTS agreement_measure_raci (
    agreement_measure_raci_id INT AUTO_INCREMENT PRIMARY KEY,
    agreement_measure_id INT NOT NULL,
    raci_role_id INT NOT NULL,
    user_account_id INT NULL,
    internal_team_id INT NULL,
    client_id INT NULL,
    supplier_id INT NULL,
    notes TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_measure_raci_measure FOREIGN KEY (agreement_measure_id) REFERENCES agreement_measure(agreement_measure_id) ON DELETE CASCADE,
    CONSTRAINT fk_measure_raci_role FOREIGN KEY (raci_role_id) REFERENCES raci_role(raci_role_id),
    CONSTRAINT fk_measure_raci_user FOREIGN KEY (user_account_id) REFERENCES user_account(user_account_id),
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
    changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_measure_history_measure (agreement_measure_id),
    CONSTRAINT fk_measure_history_measure FOREIGN KEY (agreement_measure_id) REFERENCES agreement_measure(agreement_measure_id) ON DELETE CASCADE,
    CONSTRAINT fk_measure_history_user FOREIGN KEY (changed_by_user_id) REFERENCES user_account(user_account_id)
  )`,

  // ── Measure RACI completeness view ────────────────────────────────────────
  `CREATE OR REPLACE VIEW vw_measures_missing_accountable AS
    SELECT am.agreement_measure_id, am.agreement_version_id, am.measure_name
    FROM agreement_measure am
    LEFT JOIN agreement_measure_raci amr ON amr.agreement_measure_id = am.agreement_measure_id
    LEFT JOIN raci_role rr ON rr.raci_role_id = amr.raci_role_id AND rr.role_code = 'A'
    GROUP BY am.agreement_measure_id, am.agreement_version_id, am.measure_name
    HAVING COUNT(rr.raci_role_id) <> 1`,

  // ── Measure lookup seed data ───────────────────────────────────────────────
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
  // 2. Rename customer_id → client_id in all tables
  `ALTER TABLE agreement CHANGE COLUMN IF EXISTS customer_id client_id INT NULL`,
  `ALTER TABLE agreement_party CHANGE COLUMN IF EXISTS customer_id client_id INT NULL`,
  `ALTER TABLE agreement_raci CHANGE COLUMN IF EXISTS customer_id client_id INT NULL`,
  `ALTER TABLE agreement_measure_raci CHANGE COLUMN IF EXISTS customer_id client_id INT NULL`,
  // 3. Drop old organisation_id columns
  `ALTER TABLE agreement_party DROP COLUMN IF EXISTS organisation_id`,
  `ALTER TABLE agreement_raci DROP COLUMN IF EXISTS organisation_id`,
  `ALTER TABLE agreement_measure_raci DROP COLUMN IF EXISTS organisation_id`,
  `ALTER TABLE supplier DROP COLUMN IF EXISTS organisation_id`,
  // 4. Add supplier_type if not yet present
  `ALTER TABLE supplier ADD COLUMN IF NOT EXISTS supplier_type VARCHAR(100) NULL`,
  // 5. Drop old tables (order matters — customer before organisation)
  `DROP TABLE IF EXISTS customer`,
  `DROP TABLE IF EXISTS organisation`,

  // ── Schema evolution: RACI & ownership redesign ───────────────────────────

  // team_role lookup
  `CREATE TABLE IF NOT EXISTS team_role (
    team_role_id INT AUTO_INCREMENT PRIMARY KEY,
    role_code VARCHAR(50) NOT NULL UNIQUE,
    role_name VARCHAR(100) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `INSERT IGNORE INTO team_role (role_code, role_name, sort_order) VALUES
    ('SNR_MANAGER', 'Snr Manager', 1),
    ('MANAGER', 'Manager', 2),
    ('TEAM_LEAD', 'Team Lead', 3),
    ('PRIMARY_ENGINEER', 'Primary Engineer', 4),
    ('SECONDARY_ENGINEER', 'Secondary Engineer', 5)`,

  // business_unit — owned by a client
  `CREATE TABLE IF NOT EXISTS business_unit (
    bu_id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    bu_name VARCHAR(200) NOT NULL,
    bu_code VARCHAR(50) NOT NULL,
    description TEXT NULL,
    archived_at DATETIME NULL,
    archived_reason VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_bu_client FOREIGN KEY (client_id) REFERENCES client(client_id)
  )`,

  // Seed one default BU per active client (idempotent — only inserts if no BU for that client yet)
  `INSERT INTO business_unit (client_id, bu_name, bu_code)
    SELECT c.client_id,
           CONCAT(c.client_name, ' - Default BU'),
           CONCAT(SUBSTR(c.client_code, 1, 40), '-default')
    FROM client c
    WHERE c.archived_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM business_unit b WHERE b.client_id = c.client_id
      )`,

  // Add bu_id to internal_team (nullable; enforce via UI/API for new records)
  `ALTER TABLE internal_team ADD COLUMN IF NOT EXISTS bu_id INT NULL`,
  `ALTER TABLE internal_team DROP FOREIGN KEY IF EXISTS fk_team_bu`,
  `ALTER TABLE internal_team ADD CONSTRAINT fk_team_bu FOREIGN KEY (bu_id) REFERENCES business_unit(bu_id)`,

  // Add team_role_id to user_account
  `ALTER TABLE user_account ADD COLUMN IF NOT EXISTS team_role_id INT NULL`,
  `ALTER TABLE user_account DROP FOREIGN KEY IF EXISTS fk_user_team_role`,
  `ALTER TABLE user_account ADD CONSTRAINT fk_user_team_role FOREIGN KEY (team_role_id) REFERENCES team_role(team_role_id)`,

  // Migrate existing agreement_raci: copy user's team into internal_team_id where blank, then drop user col
  `UPDATE agreement_raci ar
     INNER JOIN user_account ua ON ua.user_account_id = ar.user_account_id
   SET ar.internal_team_id = COALESCE(ar.internal_team_id, ua.internal_team_id)
   WHERE ar.user_account_id IS NOT NULL`,
  `ALTER TABLE agreement_raci DROP FOREIGN KEY IF EXISTS fk_agreement_raci_user`,
  `ALTER TABLE agreement_raci DROP COLUMN IF EXISTS user_account_id`,

  // Migrate existing agreement_measure_raci similarly
  `UPDATE agreement_measure_raci amr
     INNER JOIN user_account ua ON ua.user_account_id = amr.user_account_id
   SET amr.internal_team_id = COALESCE(amr.internal_team_id, ua.internal_team_id)
   WHERE amr.user_account_id IS NOT NULL`,
  `ALTER TABLE agreement_measure_raci DROP FOREIGN KEY IF EXISTS fk_measure_raci_user`,
  `ALTER TABLE agreement_measure_raci DROP COLUMN IF EXISTS user_account_id`,

  // agreement_version: rename owner_user_id → owner_team_id, approved_by_user_id → approved_by_team_id
  `ALTER TABLE agreement_version DROP FOREIGN KEY IF EXISTS fk_agreement_version_owner`,
  `ALTER TABLE agreement_version DROP FOREIGN KEY IF EXISTS fk_agreement_version_approved_by`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS owner_user_id owner_team_id INT NULL`,
  `ALTER TABLE agreement_version CHANGE COLUMN IF EXISTS approved_by_user_id approved_by_team_id INT NULL`,
  `ALTER TABLE agreement_version DROP FOREIGN KEY IF EXISTS fk_agreement_version_owner_team`,
  `ALTER TABLE agreement_version ADD CONSTRAINT fk_agreement_version_owner_team FOREIGN KEY (owner_team_id) REFERENCES internal_team(internal_team_id)`,
  `ALTER TABLE agreement_version DROP FOREIGN KEY IF EXISTS fk_agreement_version_approved_by_team`,
  `ALTER TABLE agreement_version ADD CONSTRAINT fk_agreement_version_approved_by_team FOREIGN KEY (approved_by_team_id) REFERENCES internal_team(internal_team_id)`,

  // agreement_review_schedule: rename review_owner_user_id → review_owner_team_id
  `ALTER TABLE agreement_review_schedule DROP FOREIGN KEY IF EXISTS fk_review_schedule_owner`,
  `ALTER TABLE agreement_review_schedule CHANGE COLUMN IF EXISTS review_owner_user_id review_owner_team_id INT NULL`,
  `ALTER TABLE agreement_review_schedule DROP FOREIGN KEY IF EXISTS fk_review_schedule_owner_team`,
  `ALTER TABLE agreement_review_schedule ADD CONSTRAINT fk_review_schedule_owner_team FOREIGN KEY (review_owner_team_id) REFERENCES internal_team(internal_team_id)`,
]
