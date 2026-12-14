-- Independent quarterly estate walkabout schedule.
-- Does not alter inspections, answers, actions, PDFs, emails, or analytics objects.

CREATE TABLE IF NOT EXISTS walkabout_schedule_imports (
  id VARCHAR(255) PRIMARY KEY,
  source_type VARCHAR(50) NOT NULL,
  file_name VARCHAR(500),
  imported_by VARCHAR(255),
  row_count INTEGER,
  summary JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS walkabout_schedule_visits (
  id VARCHAR(255) PRIMARY KEY,
  walkabout_code VARCHAR(50) NOT NULL,
  import_id VARCHAR(255) REFERENCES walkabout_schedule_imports(id) ON DELETE SET NULL,
  source_type VARCHAR(50) NOT NULL,
  source_key VARCHAR(128) NOT NULL,
  legacy_group_key VARCHAR(128),
  original_scheduled_date DATE NOT NULL,
  scheduled_date DATE NOT NULL,
  start_time VARCHAR(20),
  meeting_point TEXT,
  meeting_point_variants JSONB NOT NULL DEFAULT '[]'::jsonb,
  housing_officer_name VARCHAR(255),
  tenancy_operational_manager VARCHAR(255),
  estate_team_manager VARCHAR(255),
  rio_name VARCHAR(255),
  status VARCHAR(30) NOT NULL DEFAULT 'scheduled',
  cancel_note TEXT,
  cancelled_at TIMESTAMPTZ,
  cancelled_by VARCHAR(255),
  event_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT walkabout_schedule_visits_status_check CHECK (status IN ('scheduled', 'cancelled'))
);

CREATE UNIQUE INDEX IF NOT EXISTS walkabout_schedule_visits_code_uidx
  ON walkabout_schedule_visits (walkabout_code);

CREATE UNIQUE INDEX IF NOT EXISTS walkabout_schedule_visits_source_key_uidx
  ON walkabout_schedule_visits (source_key);

CREATE INDEX IF NOT EXISTS walkabout_schedule_visits_scheduled_date_idx
  ON walkabout_schedule_visits (scheduled_date);

CREATE INDEX IF NOT EXISTS walkabout_schedule_visits_original_date_idx
  ON walkabout_schedule_visits (original_scheduled_date);

CREATE TABLE IF NOT EXISTS walkabout_schedule_locations (
  id VARCHAR(255) PRIMARY KEY,
  visit_id VARCHAR(255) NOT NULL REFERENCES walkabout_schedule_visits(id) ON DELETE CASCADE,
  source_key VARCHAR(180) NOT NULL,
  source_row_number INTEGER,
  legacy_slot SMALLINT,
  address VARCHAR(500) NOT NULL,
  postcode VARCHAR(20),
  estate_name VARCHAR(255),
  block_id VARCHAR(255) REFERENCES blocks(id) ON DELETE SET NULL,
  source_block_ref VARCHAR(255),
  block_match_method VARCHAR(40),
  meeting_point_raw TEXT,
  meeting_point_alt TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS walkabout_schedule_locations_source_key_uidx
  ON walkabout_schedule_locations (source_key);

CREATE INDEX IF NOT EXISTS walkabout_schedule_locations_visit_id_idx
  ON walkabout_schedule_locations (visit_id);

CREATE INDEX IF NOT EXISTS walkabout_schedule_locations_block_id_idx
  ON walkabout_schedule_locations (block_id);

CREATE TABLE IF NOT EXISTS walkabout_schedule_matches (
  id VARCHAR(255) PRIMARY KEY,
  location_id VARCHAR(255) NOT NULL REFERENCES walkabout_schedule_locations(id) ON DELETE CASCADE,
  match_kind VARCHAR(30) NOT NULL,
  review_state VARCHAR(30) NOT NULL,
  inspection_id VARCHAR(255) REFERENCES inspections(id) ON DELETE SET NULL,
  match_method VARCHAR(40),
  confidence VARCHAR(30),
  date_delta_days INTEGER,
  completed_on DATE,
  evidence_note TEXT,
  evidence_reference TEXT,
  recorded_by VARCHAR(255),
  recorded_at TIMESTAMPTZ,
  reviewed_by VARCHAR(255),
  reviewed_at TIMESTAMPTZ,
  audit_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT walkabout_schedule_matches_kind_check CHECK (match_kind IN ('inspection', 'external')),
  CONSTRAINT walkabout_schedule_matches_review_check CHECK (review_state IN ('proposed', 'confirmed', 'rejected')),
  CONSTRAINT walkabout_schedule_matches_external_evidence_check CHECK (
    match_kind <> 'external'
    OR review_state <> 'confirmed'
    OR (
      evidence_note IS NOT NULL
      AND length(trim(evidence_note)) > 0
      AND completed_on IS NOT NULL
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS walkabout_schedule_matches_location_inspection_uidx
  ON walkabout_schedule_matches (location_id, inspection_id)
  WHERE inspection_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS walkabout_schedule_matches_one_confirmed_uidx
  ON walkabout_schedule_matches (location_id)
  WHERE review_state = 'confirmed';

CREATE UNIQUE INDEX IF NOT EXISTS walkabout_schedule_matches_inspection_confirmed_uidx
  ON walkabout_schedule_matches (inspection_id)
  WHERE review_state = 'confirmed'
    AND match_kind = 'inspection'
    AND inspection_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS walkabout_schedule_matches_location_id_idx
  ON walkabout_schedule_matches (location_id);

CREATE INDEX IF NOT EXISTS walkabout_schedule_matches_review_state_idx
  ON walkabout_schedule_matches (review_state);
