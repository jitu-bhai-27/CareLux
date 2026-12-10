-- CareLux PostgreSQL schema v0.1 (Phase 0)
-- Requires: pgcrypto, citext (PostGIS removed: distance uses lat/lng + haversine)

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- ============ IDENTITY ============
CREATE TYPE user_role AS ENUM ('patient','doctor','admin');
CREATE TYPE account_status AS ENUM ('active','suspended','deleted');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role user_role NOT NULL,
  email citext UNIQUE,
  phone text UNIQUE,
  password_hash text,
  status account_status NOT NULL DEFAULT 'active',
  mfa_enabled boolean NOT NULL DEFAULT false,
  last_seen_at timestamptz,
  hide_last_seen boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE device_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash text NOT NULL,
  device_name text,
  platform text CHECK (platform IN ('ios','android','web')),
  push_token text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_roles (
  id serial PRIMARY KEY,
  name text UNIQUE NOT NULL,         -- super_admin, verifier, support, finance, moderator
  permissions text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE admin_users (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  role_id int NOT NULL REFERENCES admin_roles(id),
  full_name text NOT NULL
);

-- ============ PATIENTS ============
CREATE TABLE patient_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  date_of_birth date,
  gender text,
  photo_url text,
  preferred_language text DEFAULT 'en',
  default_address jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE dependents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patient_profiles(user_id) ON DELETE CASCADE,
  full_name text NOT NULL,
  relation text,
  date_of_birth date,
  gender text
);

-- ============ DOCTORS ============
CREATE TABLE specialties (
  id serial PRIMARY KEY,
  parent_id int REFERENCES specialties(id),
  name text NOT NULL,
  home_visit_eligible boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE problem_categories (
  id serial PRIMARY KEY,
  name text NOT NULL,
  specialty_id int REFERENCES specialties(id),
  is_emergency boolean NOT NULL DEFAULT false
);

CREATE TYPE application_status AS ENUM
  ('submitted','under_review','documents_required','approved','rejected','suspended','renewal_required');

CREATE TABLE doctor_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  full_name text NOT NULL,
  email citext NOT NULL,
  phone text NOT NULL,
  qualification text NOT NULL,
  registration_number text NOT NULL,
  registration_council text NOT NULL,
  specialty_id int NOT NULL REFERENCES specialties(id),
  years_experience int,
  status application_status NOT NULL DEFAULT 'submitted',
  reviewed_by uuid REFERENCES users(id),
  review_reason text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (registration_number, registration_council)
);
CREATE TABLE doctor_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES doctor_applications(id) ON DELETE CASCADE,
  doc_type text NOT NULL,
  storage_key text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE doctors (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  platform_doctor_id text UNIQUE NOT NULL,   -- separate from medical registration number
  application_id uuid NOT NULL REFERENCES doctor_applications(id),
  full_name text NOT NULL,
  photo_url text,
  bio text,
  years_experience int,
  languages text[] NOT NULL DEFAULT '{}',
  primary_specialty_id int NOT NULL REFERENCES specialties(id),
  clinic_name text,
  clinic_address text,                       -- public clinic only, never home address
  clinic_lat double precision, clinic_lng double precision,
  home_visit_enabled boolean NOT NULL DEFAULT true,
  accepting_bookings boolean NOT NULL DEFAULT true,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  rating_avg numeric(3,2) NOT NULL DEFAULT 0,
  rating_count int NOT NULL DEFAULT 0,
  listed boolean NOT NULL DEFAULT false,     -- true only if approved AND subscription active
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE doctor_service_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id) ON DELETE CASCADE,
  city text, pin_code text,
  radius_km numeric,
  center_lat double precision, center_lng double precision
);

CREATE TABLE doctor_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time time NOT NULL,
  slot_minutes int NOT NULL DEFAULT 30
);
CREATE TABLE schedule_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text
);

CREATE TABLE fee_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id) ON DELETE CASCADE,
  consultation_fee int NOT NULL,       -- in paise
  home_visit_fee int NOT NULL,
  followup_fee int,
  extra_charges_note text,             -- medicines, injections, lab, night/travel
  effective_from timestamptz NOT NULL DEFAULT now()
);

-- ============ BOOKINGS (no payments; patient pays doctor directly) ============
CREATE TYPE booking_status AS ENUM
 ('draft','requested','accepted','en_route','arrived','in_progress','completed',
  'rejected','cancelled_by_patient','cancelled_by_doctor','no_show','rescheduled');

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text UNIQUE,
  patient_id uuid NOT NULL REFERENCES patient_profiles(user_id),
  dependent_id uuid REFERENCES dependents(id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  service_type text NOT NULL CHECK (service_type IN ('home_visit','consultation','followup')),
  is_immediate boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz,
  visit_address jsonb NOT NULL,
  visit_lat double precision, visit_lng double precision,
  chief_complaint text,
  fee_snapshot jsonb NOT NULL,         -- price frozen at request time
  status booking_status NOT NULL DEFAULT 'requested',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_doctor_idx ON bookings (doctor_id, status, scheduled_at);
CREATE INDEX bookings_patient_idx ON bookings (patient_id, status, scheduled_at);
-- double-booking guard is enforced in a transaction + unique slot check in service layer

CREATE TABLE booking_status_history (
  id bigserial PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status booking_status,
  to_status booking_status NOT NULL,
  actor_id uuid REFERENCES users(id),
  reason text,
  at timestamptz NOT NULL DEFAULT now()
);

-- ============ VISITS & MEDICAL RECORDS (versioned, never overwritten) ============
CREATE TABLE visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid UNIQUE NOT NULL REFERENCES bookings(id),
  patient_id uuid NOT NULL REFERENCES patient_profiles(user_id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  arrived_at timestamptz, started_at timestamptz, completed_at timestamptz,
  current_version int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TYPE record_state AS ENUM ('draft','final','amended','cancelled');
CREATE TABLE visit_report_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid NOT NULL REFERENCES visits(id),
  version int NOT NULL,
  state record_state NOT NULL DEFAULT 'draft',
  history_text text, examination text, assessment text, treatment text,
  advice text, followup_plan text, followup_date date,
  tests_recommended jsonb,
  prescription jsonb,                  -- [{medicine,dose,route,frequency,duration,instructions}]
  amend_reason text,
  author_id uuid NOT NULL REFERENCES users(id),
  signed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (visit_id, version)
);
CREATE TABLE attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  visit_id uuid REFERENCES visits(id),
  storage_key text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL,
  scanned_clean boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE access_grants (            -- patient consent for doctor to see history
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patient_profiles(user_id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  scope text NOT NULL DEFAULT 'visit_history',
  purpose text,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

-- ============ CHAT (WhatsApp-style, 1-to-1) ============
CREATE TYPE conversation_state AS ENUM ('pending','active','closed');
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patient_profiles(user_id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  initiated_by uuid NOT NULL REFERENCES users(id),
  state conversation_state NOT NULL DEFAULT 'pending',
  last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id, doctor_id)
);
CREATE TABLE conversation_members (      -- per-user settings
  conversation_id uuid REFERENCES conversations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  muted_until timestamptz,
  archived boolean NOT NULL DEFAULT false,
  last_read_message_id uuid,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE TYPE message_type AS ENUM ('text','image','video','voice','document','location','system');
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id),
  type message_type NOT NULL DEFAULT 'text',
  body text,
  attachment_id uuid REFERENCES attachments(id),
  reply_to_id uuid REFERENCES messages(id),
  forwarded boolean NOT NULL DEFAULT false,
  client_msg_id text,                    -- dedupe on retry
  edited_at timestamptz,
  deleted_for_everyone_at timestamptz,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, sender_id, client_msg_id)
);
CREATE INDEX messages_conv_idx ON messages (conversation_id, sent_at DESC);
CREATE TABLE message_receipts (
  message_id uuid REFERENCES messages(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  delivered_at timestamptz,
  read_at timestamptz,
  PRIMARY KEY (message_id, user_id)
);
CREATE TABLE message_deleted_for_user (
  message_id uuid REFERENCES messages(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  PRIMARY KEY (message_id, user_id)
);
CREATE TABLE user_blocks (
  blocker_id uuid REFERENCES users(id),
  blocked_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE abuse_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users(id),
  target_type text NOT NULL CHECK (target_type IN ('conversation','message','review','user')),
  target_id uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  handled_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ REVIEWS & FAVORITES ============
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid UNIQUE NOT NULL REFERENCES visits(id),   -- only completed visits
  patient_id uuid NOT NULL REFERENCES patient_profiles(user_id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  communication smallint, punctuality smallint, professionalism smallint,
  body text,
  doctor_reply text,
  status text NOT NULL DEFAULT 'published',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE favorites (
  patient_id uuid REFERENCES patient_profiles(user_id) ON DELETE CASCADE,
  doctor_id uuid REFERENCES doctors(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, doctor_id)
);

-- ============ DOCTOR SUBSCRIPTIONS & PROMO CODES (admin managed) ============
CREATE TABLE subscription_plans (
  id serial PRIMARY KEY,
  name text NOT NULL,
  price int NOT NULL,                  -- paise per period
  duration_months int NOT NULL CHECK (duration_months > 0),
  active boolean NOT NULL DEFAULT true
);
CREATE TYPE promo_type AS ENUM ('percent','flat','free_months');
CREATE TABLE promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code citext UNIQUE NOT NULL,
  type promo_type NOT NULL,
  value int NOT NULL,                  -- percent, paise, or months
  discount_months int,                 -- how many billing months the discount applies
  max_redemptions int,                 -- NULL = unlimited
  per_doctor_limit int NOT NULL DEFAULT 1,
  plan_ids int[],                      -- NULL = all plans
  valid_from timestamptz, valid_until timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  plan_id int NOT NULL REFERENCES subscription_plans(id),
  status text NOT NULL CHECK (status IN ('active','expired','cancelled','pending')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  source text NOT NULL CHECK (source IN ('paid','promo','admin_grant')),
  granted_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subs_doctor_idx ON subscriptions (doctor_id, ends_at DESC);
CREATE TABLE promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_id uuid NOT NULL REFERENCES promo_codes(id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  subscription_id uuid REFERENCES subscriptions(id),
  discount_amount int NOT NULL DEFAULT 0,
  redeemed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid REFERENCES subscriptions(id),
  doctor_id uuid NOT NULL REFERENCES doctors(user_id),
  gateway text NOT NULL DEFAULT 'razorpay',
  gateway_order_id text UNIQUE,
  gateway_payment_id text UNIQUE,
  amount int NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL CHECK (status IN ('created','paid','failed','refunded')),
  invoice_no text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ NOTIFICATIONS, SUPPORT, AUDIT ============
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text,                           -- never sensitive medical detail
  deep_link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  subject text NOT NULL, body text,
  status text NOT NULL DEFAULT 'open',
  assigned_to uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_events (            -- append-only; revoke UPDATE/DELETE on this table
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id),
  actor_role text,
  action text NOT NULL,                -- e.g. record.view, chat.view_reported, promo.create
  object_type text, object_id text,
  reason text,
  ip inet,
  meta jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_actor_idx ON audit_events (actor_id, at DESC);
CREATE INDEX audit_object_idx ON audit_events (object_type, object_id);
