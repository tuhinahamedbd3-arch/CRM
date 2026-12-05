# Student Application CRM

An AI-powered international student admissions CRM designed for education agencies. It extracts 16 structured applicant fields from multi-document bundles (Passport, Application Form, Parents' NID/Passport, Transcript/Certificate, Birth/Bank Certificates) in parallel within ~40–50 seconds, validates MRZ check digits, resolves academic duration via Scholaro country rules, encrypts portal credentials at rest, and exposes a Phase-2 browser extension autofill API.

---

## 1. Architecture Overview

- **Frontend**: React 19 + Vite + TypeScript + Tailwind CSS v4 + Motion (`motion/react`) + Recharts + Lucide icons.
- **Backend**: Express + TypeScript (`server.ts`) running concurrently with Vite middleware in development and static `dist/` serving in production.
- **Database**: Cloud SQL PostgreSQL (or local Docker Postgres) managed with **Drizzle ORM** (`src/db/schema.ts`, `src/db/index.ts`).
- **Authentication & RBAC**: Firebase Authentication (Google Sign-In) with in-memory ID tokens and `admin` / `staff` role enforcement.
- **Concurrent Extraction & SSE**: `ScanQueueManager` (`src/server/scanQueue.ts`) processes all uploaded files concurrently, runs the 2-pass **Field Resolution Engine** (`src/server/fieldResolutionEngine.ts`), and streams live `file_progress` and `field_found` events over Server-Sent Events (`GET /api/scan/:jobId/stream`).
- **Multimodal AI Provider Abstraction**: `IMultimodalExtractor` (`src/server/llmProvider.ts`) defaults to Gemini (`gemini-4-hydrogen`) and can be switched via `LLM_PROVIDER` (`gemini` | `openai`) and `LLM_MODEL`.
- **Storage Abstraction**: `IFileStorage` (`src/server/storage.ts`) defaults to path-confined `LocalDiskStorage` and supports S3-compatible configuration via `STORAGE_DRIVER=s3`.
- **Security & Encryption**: Residential addresses, parent ID numbers, and university portal credentials are encrypted at rest with **AES-256-GCM** (`src/server/crypto.ts`), protected by rate limiters, `zod` schema validation, upload sanitization, and full audit logging.

---

## 2. Database Schema (`src/db/schema.ts`)

1. `users`: Staff accounts (`uid`, `email`, `display_name`, `role`: `'admin' | 'staff'`).
2. `universities` & `majors`: Searchable reference directories with default portal URLs.
3. `students`: Normalized 16-field applicant portfolios, AES-256-GCM encrypted address & parent IDs, and full `resolved_fields_json` provenance metadata.
4. `student_documents`: Archived file metadata & storage keys linked to each student.
5. `applications`: Multiple university applications per student (`Draft | Applied | Offer | Rejected`) with AES-256-GCM encrypted portal username/password.
6. `education_duration_cache`: Cached Scholaro country + degree level durations (`junior_high`, `senior_high`, `bachelor`, `master`).
7. `audit_logs`: Immutable log of scans, portfolio edits, credential reveals, and Phase-2 autofill reads.

---

## 3. Local & Cloud SQL Setup

1. Copy `.env.example` to `.env` and fill in `GEMINI_API_KEY` and `ENCRYPTION_KEY` (and `SQL_HOST`/`SQL_USER`/`SQL_PASSWORD`/`SQL_DB_NAME` for Cloud SQL or local Docker Postgres).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Push Drizzle schema (when running locally against Postgres):
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
   Or start Postgres + Redis via Docker:
   ```bash
   docker compose up -d postgres redis
   ```
4. Start the development server on port `3000`:
   ```bash
   npm run dev
   ```
5. Run automated tests:
   ```bash
   npx vitest run
   ```

---

## 4. Phase-2 Browser Extension Autofill API

CORS is enabled for `chrome-extension://*` origins on the autofill endpoints. Staff can mint a short-lived 15-minute extension token from **Settings → Generate 15-Min Token** (`POST /api/auth/extension-token`).

### `GET /api/students/:id/autofill-profile`
Headers: `Authorization: Bearer <extension_or_firebase_token>`

```json
{
  "schemaVersion": "2026-01",
  "studentId": 1,
  "passport": {
    "passportNumber": "AD4116107",
    "surname": "NAKA",
    "givenName": "MISS KORNCHAWAN",
    "fullName": "MISS KORNCHAWAN NAKA",
    "nationality": "THAI",
    "placeOfBirth": "BANGKOK",
    "dateOfBirth": "2003-10-13",
    "issueDate": "2026-11-11",
    "expiryDate": "2031-11-10"
  },
  "contact": {
    "phone": "+66970765546",
    "email": "nakakornch107@goedumail.com",
    "address": "27 CHALAEMNIMIT 4, BANGKOK,BANG KHO LAEM, BANGKOK 10120, THAILAND"
  },
  "parents": {
    "father": {
      "name": "CHAROEN NAKA",
      "dateOfBirth": "",
      "idOrPassportNumber": ""
    },
    "mother": {
      "name": "WANPEN JIRAPISANKOON",
      "dateOfBirth": "",
      "idOrPassportNumber": ""
    }
  },
  "education": {
    "institutionName": "CHULALONGKORN UNIVERSITY",
    "subjectMajor": "AGRICULTURAL RESOURCES ADMINISTRATION",
    "duration": "2022-07-10 to 2026-06-25"
  },
  "applications": [
    {
      "applicationId": 1,
      "universityName": "Zhejiang University",
      "majorName": "Agricultural Resources & Environment",
      "status": "Draft",
      "portalUrl": "https://iczu.zju.edu.cn/",
      "credentials": {
        "username": "applicant_01",
        "password": "decrypted_on_demand"
      }
    }
  ]
}
```

### `GET /api/applications/:id`
Returns target `universityName`, `majorName`, `status`, `portalUrl`, and decrypted `credentials`.
