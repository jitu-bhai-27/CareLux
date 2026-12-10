-- Phase 1 additions (patient app backend)

-- Patients sign up by phone OTP; profile is completed after first login.
ALTER TABLE patient_profiles ALTER COLUMN full_name SET DEFAULT '';

-- OTP login (codes stored hashed, short expiry, attempt limit)
CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_idx ON otp_codes (phone, created_at DESC);

-- Refresh token rotation with reuse detection
ALTER TABLE device_sessions ADD COLUMN prev_refresh_token_hash text;
ALTER TABLE device_sessions ADD COLUMN last_used_at timestamptz;

-- Distance search without PostGIS
CREATE INDEX doctors_latlng_idx ON doctors (clinic_lat, clinic_lng) WHERE listed;
CREATE INDEX doctors_listed_idx ON doctors (listed, primary_specialty_id);

-- Hard guard against double booking the same doctor slot
CREATE UNIQUE INDEX bookings_slot_unique
  ON bookings (doctor_id, scheduled_at)
  WHERE scheduled_at IS NOT NULL
    AND status IN ('requested','accepted','en_route','arrived','in_progress');

-- Extra review dimensions from the spec
ALTER TABLE reviews ADD COLUMN visit_experience smallint;
ALTER TABLE reviews ADD COLUMN clarity smallint;
ALTER TABLE reviews ADD CONSTRAINT reviews_dims_chk CHECK (
  (communication IS NULL OR communication BETWEEN 1 AND 5) AND
  (punctuality IS NULL OR punctuality BETWEEN 1 AND 5) AND
  (professionalism IS NULL OR professionalism BETWEEN 1 AND 5) AND
  (visit_experience IS NULL OR visit_experience BETWEEN 1 AND 5) AND
  (clarity IS NULL OR clarity BETWEEN 1 AND 5)
);

-- Symptom routing keywords (routing aid only, NOT a diagnostic tool)
ALTER TABLE problem_categories ADD COLUMN keywords text[] NOT NULL DEFAULT '{}';
ALTER TABLE problem_categories ADD COLUMN emergency_message text;

-- Privacy: access/export/deletion requests handled by admins
CREATE TABLE data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL CHECK (type IN ('export','delete','correction')),
  note text,
  status text NOT NULL DEFAULT 'open',
  handled_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz
);

-- Chat helpers
CREATE INDEX messages_search_idx ON messages (conversation_id) WHERE deleted_for_everyone_at IS NULL;
CREATE INDEX receipts_unread_idx ON message_receipts (user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

-- Audit log is append-only: block UPDATE and DELETE for everyone, including the app role.
CREATE FUNCTION audit_events_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_immutable();

-- Clinical report versions are append-only too (amend = new version, never overwrite).
-- Only the draft -> final signing step may update a row, and only while it is still a draft.
CREATE FUNCTION report_versions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'report versions cannot be deleted';
  END IF;
  IF OLD.state <> 'draft' THEN
    RAISE EXCEPTION 'finalized report versions cannot be modified; create an amendment';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER report_versions_no_change BEFORE UPDATE OR DELETE ON visit_report_versions
  FOR EACH ROW EXECUTE FUNCTION report_versions_guard();
