import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Staff Users (linked to Firebase Auth UID)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('CRM Staff'),
  role: text('role').notNull().default('staff'), // 'admin' | 'staff'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Universities Directory (+ Hidden Excel Vault Portal Credentials & Notes)
export const universities = pgTable('universities', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  country: text('country').notNull().default('China'),
  city: text('city').notNull().default(''),
  defaultPortalUrl: text('default_portal_url').notNull().default(''),
  defaultUsernameEncrypted: text('default_username_encrypted').notNull().default(''),
  defaultPasswordEncrypted: text('default_password_encrypted').notNull().default(''),
  notes: text('notes').notNull().default(''),
  extraMetaJson: jsonb('extra_meta_json'),
  additionalAccountsEncrypted: text('additional_accounts_encrypted').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 3. Majors Directory
export const majors = pgTable('majors', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  degreeLevel: text('degree_level').notNull().default('Bachelor'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 4. Student Portfolios (stores normalized resolved profile + field metadata JSON)
export const students = pgTable('students', {
  id: serial('id').primaryKey(),
  passportNumber: text('passport_number').notNull().default(''),
  surname: text('surname').notNull().default(''),
  givenName: text('given_name').notNull().default(''),
  fullName: text('full_name').notNull(),
  nationality: text('nationality').notNull().default(''),
  placeOfBirth: text('place_of_birth').notNull().default(''),
  dateOfBirth: text('date_of_birth').notNull().default(''),
  passportIssueDate: text('passport_issue_date').notNull().default(''),
  passportExpiryDate: text('passport_expiry_date').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  addressEncrypted: text('address_encrypted').notNull().default(''),
  fatherName: text('father_name').notNull().default(''),
  fatherDob: text('father_dob').notNull().default(''),
  fatherIdEncrypted: text('father_id_encrypted').notNull().default(''),
  motherName: text('mother_name').notNull().default(''),
  motherDob: text('mother_dob').notNull().default(''),
  motherIdEncrypted: text('mother_id_encrypted').notNull().default(''),
  institutionName: text('institution_name').notNull().default(''),
  subjectMajor: text('subject_major').notNull().default(''),
  educationLevel: text('education_level').notNull().default(''),
  educationDuration: text('education_duration').notNull().default(''),
  resolvedFieldsJson: jsonb('resolved_fields_json').notNull(),
  createdByUid: text('created_by_uid').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
  deletedByUid: text('deleted_by_uid').notNull().default(''),
});

// 5. Uploaded Documents per Student
export const studentDocuments = pgTable('student_documents', {
  id: serial('id').primaryKey(),
  studentId: integer('student_id')
    .references(() => students.id, { onDelete: 'cascade' })
    .notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSizeBytes: integer('file_size_bytes').notNull(),
  documentType: text('document_type').notNull(), // Passport, Application Form, etc.
  storageKey: text('storage_key').notNull(),
  extractedRawJson: jsonb('extracted_raw_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 6. University Applications per Student (supports multiple applications + encrypted portal credentials)
export const applications = pgTable('applications', {
  id: serial('id').primaryKey(),
  studentId: integer('student_id')
    .references(() => students.id, { onDelete: 'cascade' })
    .notNull(),
  universityId: integer('university_id')
    .references(() => universities.id)
    .notNull(),
  majorId: integer('major_id')
    .references(() => majors.id)
    .notNull(),
  universityName: text('university_name').notNull(),
  majorName: text('major_name').notNull(),
  status: text('status').notNull().default('Draft'), // Draft | Applied | Offer | Rejected
  portalUrl: text('portal_url').notNull().default(''),
  portalUsernameEncrypted: text('portal_username_encrypted').notNull().default(''),
  portalPasswordEncrypted: text('portal_password_encrypted').notNull().default(''),
  appliedAt: timestamp('applied_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 7. Scholaro Education Duration Cache (country + level -> years)
export const educationDurationCache = pgTable(
  'education_duration_cache',
  {
    id: serial('id').primaryKey(),
    countryKey: text('country_key').notNull(), // normalized lowercase e.g. 'thailand' / 'thai'
    levelKey: text('level_key').notNull(), // 'junior_high' | 'senior_high' | 'bachelor' | 'master'
    durationYears: integer('duration_years').notNull(),
    source: text('source').notNull().default('manual_seed'), // 'scholaro' | 'manual_seed' | 'admin_override'
    sourceUrl: text('source_url').notNull().default('https://www.scholaro.com/'),
    notes: text('notes').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('edu_country_level_idx').on(table.countryKey, table.levelKey),
  ]
);

// 8. Audit Logs (who viewed/edited/revealed/applied)
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUid: text('actor_uid').notNull(),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(), // 'SCAN_COMPLETED' | 'STUDENT_CREATED' | 'STUDENT_UPDATED' | 'CREDENTIALS_REVEALED' | 'PORTAL_APPLIED' | 'AUTOFILL_READ'
  entityType: text('entity_type').notNull(), // 'student' | 'application' | 'duration_cache'
  entityId: text('entity_id').notNull(),
  details: text('details').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. University Offline Form Templates (uploaded DOCX/PDF/Image forms + highlighted field coordinates/locators)
export const universityOfflineForms = pgTable('university_offline_forms', {
  id: serial('id').primaryKey(),
  universityId: integer('university_id').references(() => universities.id, {
    onDelete: 'set null',
  }),
  universityName: text('university_name').notNull(),
  majorName: text('major_name').notNull().default(''),
  formTitle: text('form_title').notNull(),
  fillPrompt: text('fill_prompt').notNull().default(''),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileFormat: text('file_format').notNull(), // 'docx' | 'pdf' | 'image'
  storageKey: text('storage_key').notNull(),
  pageCount: integer('page_count').notNull().default(1),
  slotsJson: jsonb('slots_json').notNull(),
  createdByUid: text('created_by_uid').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
  deletedByUid: text('deleted_by_uid').notNull().default(''),
});

// 10. Persistent File Blobs (survives container resets so student photos, scans & forms never vanish)
export const storedFiles = pgTable('stored_files', {
  id: serial('id').primaryKey(),
  storageKey: text('storage_key').notNull().unique(),
  dataBase64: text('data_base64').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 11. CRM Control Panel Settings & Upgradable Runtime Configuration
export const crmSettings = pgTable('crm_settings', {
  key: text('key').primaryKey(), // e.g. 'global_config'
  valueJson: jsonb('value_json').notNull(),
  updatedByUid: text('updated_by_uid').notNull().default('system'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 12. Persistent Scan Jobs (survives server/container restarts & multi-instance routing)
export const scanJobs = pgTable('scan_jobs', {
  jobId: text('job_id').primaryKey(),
  ownerUid: text('owner_uid').notNull(),
  status: text('status').notNull().default('queued'), // 'queued' | 'processing' | 'completed' | 'failed'
  activePassMessage: text('active_pass_message').notNull().default(''),
  fileProgressJson: jsonb('file_progress_json').notNull(),
  liveFindingsJson: jsonb('live_findings_json').notNull(),
  inputDocsJson: jsonb('input_docs_json').notNull(),
  resultJson: jsonb('result_json'),
  error: text('error').notNull().default(''),
  workerInstanceId: text('worker_instance_id').notNull().default(''),
  workerPid: integer('worker_pid').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
