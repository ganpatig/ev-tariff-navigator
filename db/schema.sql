-- EV Tariff Navigator – Postgres schema for versioned tariff snapshots, saved BOMs and alerts.
-- Every snapshot is immutable: rows are keyed by snapshot_id, so any past decision can be re-run
-- against the exact data it used. Load with: python -m evtariff.db_load <snapshot_id> --dsn postgresql://...

CREATE TABLE IF NOT EXISTS snapshot (
  snapshot_id     text PRIMARY KEY,                 -- e.g. 2026.12.19-r1
  version         text NOT NULL,                    -- v2026.12.19
  label           text NOT NULL,                    -- "Data v2026.12.19"
  pulled_at       date NOT NULL,                    -- latest source retrieval date
  built_at        timestamptz NOT NULL,
  snapshot_hash   char(64) NOT NULL UNIQUE,          -- SHA-256 over dataset hashes
  mode            text NOT NULL CHECK (mode IN ('curated', 'live-refresh')),
  schema_version  int NOT NULL,
  meta            jsonb NOT NULL                    -- counts, dataset hashes, warnings, refresh report
);

CREATE TABLE IF NOT EXISTS source (
  snapshot_id   text NOT NULL REFERENCES snapshot ON DELETE CASCADE,
  source_id     text NOT NULL,
  jurisdiction  text NOT NULL,
  agency        text NOT NULL,
  title         text NOT NULL,
  url           text,
  published     text,                               -- free-form (YYYY-MM-DD, YYYY-MM, YYYY or 'current')
  retrieved     date NOT NULL,
  verification  text NOT NULL CHECK (verification IN ('official', 'secondary', 'curated')),
  notes         text,
  PRIMARY KEY (snapshot_id, source_id)
);

CREATE TABLE IF NOT EXISTS hs_line (
  snapshot_id   text NOT NULL REFERENCES snapshot ON DELETE CASCADE,
  hts_code      text NOT NULL,                      -- US 10-digit, the catalog key
  hs6           text NOT NULL,
  description   text NOT NULL,
  eu_cn         text,
  us_301        numeric(6,2) NOT NULL DEFAULT 0,    -- China Section 301 list rate
  us_301_list   text,                               -- 1, 2, 3, 4A, 4B, 2024, none, assumed
  us_232_auto   char(1) NOT NULL CHECK (us_232_auto IN ('Y', 'N', '?')),
  us_232_metal  text,                               -- '', metal (50%), deriv (25%), temp (15% in total until 2027-12-31)
  us_cert       text,                               -- Y: can be certified for US vehicle production instead of the metals duty
  us_338_ca     text,                               -- Y: on the 50% list of Canadian goods
  us_br301_ex   text,                               -- Y: exempt from the Brazil Section 301 duty
  us_fl301_ex   text,                               -- Y: exempt from the forced-labor Section 301 duty
  conf_us       text,
  conf_eu       text,
  note          text,
  PRIMARY KEY (snapshot_id, hts_code)
);

-- MFN / general rate of each importing territory for each line, with how it was obtained.
CREATE TABLE IF NOT EXISTS mfn_rate (
  snapshot_id  text NOT NULL,
  hts_code     text NOT NULL,
  territory    text NOT NULL,                       -- US, EU, UK, CA, MX, JP, KR, CN, TR, MA, TH, IN, SA
  rate_pct     numeric(7,3),
  basis        text,                                -- how it was obtained: official-*, derived-* or curated
  PRIMARY KEY (snapshot_id, hts_code, territory),
  FOREIGN KEY (snapshot_id, hts_code) REFERENCES hs_line ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS measure (
  snapshot_id  text NOT NULL REFERENCES snapshot ON DELETE CASCADE,
  measure_id   text NOT NULL,                       -- US-232-AUTO-PARTS, EU-CVD-BEV-CN, ...
  dest         text NOT NULL,
  scope        text NOT NULL CHECK (scope IN ('part', 'vehicle', 'both')),
  category     text NOT NULL,                       -- s232_auto, s301_cn, fl301, adcvd, cvd, surtax, counter, cbam, ...
  label        text NOT NULL,
  status       text NOT NULL,                       -- in_force | litigation | verify | pending | terminated
  conf         text NOT NULL,
  effective    date,
  expires      date,
  stacking     text,
  spec         jsonb NOT NULL,                      -- full rule: match, origins, by_origin, rates, exemptions
  PRIMARY KEY (snapshot_id, measure_id)
);

CREATE TABLE IF NOT EXISTS agreement (
  snapshot_id   text NOT NULL REFERENCES snapshot ON DELETE CASCADE,
  agreement_id  text NOT NULL,
  name          text NOT NULL,
  status        text NOT NULL,
  in_force      text,
  expires       text,
  conf          text,
  spec          jsonb NOT NULL,                     -- parties, cumulation, vehicle_roo, parts_pref
  PRIMARY KEY (snapshot_id, agreement_id)
);

-- Flat rate records in the plan's versioning-metadata format (one row per HTS × origin × destination × layer).
CREATE TABLE IF NOT EXISTS rate_record (
  snapshot_id           text NOT NULL REFERENCES snapshot ON DELETE CASCADE,
  hts_code              text NOT NULL,
  origin                text NOT NULL,              -- country/territory code or '*'
  dest                  text NOT NULL,
  base_rate             numeric(7,3),
  additional_duty_code  text,                       -- measure id, e.g. US-301-CN
  add_rate              numeric(7,3),
  stacking_rule         text,
  effective_date        date,
  expiration_date       date,
  source_id             text,
  source_agency         text,
  source_url            text,
  verification          text,
  record_hash           char(16) NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_record_lookup ON rate_record (snapshot_id, hts_code, dest, origin);

-- Saved BOMs and alert subscriptions (webhooks fire when a new snapshot touches a saved line).
CREATE TABLE IF NOT EXISTS saved_bom (
  bom_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  owner        text NOT NULL,                       -- user or team identifier
  assembly     text,
  markets      text[] NOT NULL DEFAULT '{}',
  state        jsonb NOT NULL,                      -- full app state (program + bom)
  snapshot_id  text REFERENCES snapshot,            -- data version the BOM was last evaluated on
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bom_line (
  bom_id     uuid NOT NULL REFERENCES saved_bom ON DELETE CASCADE,
  line_id    text NOT NULL,
  name       text NOT NULL,
  system     text,
  hts_code   text NOT NULL,
  origin     text NOT NULL,
  qty        numeric NOT NULL DEFAULT 1,
  unit_cost  numeric NOT NULL,
  incoterm   text NOT NULL DEFAULT 'FCA',
  mode       text NOT NULL DEFAULT 'ocean',
  PRIMARY KEY (bom_id, line_id)
);
CREATE INDEX IF NOT EXISTS bom_line_hs ON bom_line (hts_code);

CREATE TABLE IF NOT EXISTS alert_subscription (
  subscription_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id           uuid NOT NULL REFERENCES saved_bom ON DELETE CASCADE,
  webhook_url      text NOT NULL,
  secret_ref       text,                            -- name of the secret in the vault/env, never the secret itself
  min_severity     text NOT NULL DEFAULT 'warning',
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alert_event (
  event_id         bigserial PRIMARY KEY,
  subscription_id  uuid NOT NULL REFERENCES alert_subscription ON DELETE CASCADE,
  snapshot_from    text NOT NULL,
  snapshot_to      text NOT NULL,
  payload          jsonb NOT NULL,
  http_status      int,
  sent_at          timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE VIEW v_latest_snapshot AS
  SELECT * FROM snapshot ORDER BY built_at DESC LIMIT 1;

-- Every layer for an HTS line into a destination, latest data version.
CREATE OR REPLACE VIEW v_rate_stack AS
  SELECT r.* FROM rate_record r JOIN v_latest_snapshot s USING (snapshot_id);

-- BOM lines whose MFN rate differs between the two most recent snapshots (input for alerts).
CREATE OR REPLACE VIEW v_bom_rate_changes AS
  WITH s AS (SELECT snapshot_id, row_number() OVER (ORDER BY built_at DESC) AS rn FROM snapshot),
       cur AS (SELECT m.* FROM mfn_rate m JOIN s ON s.snapshot_id = m.snapshot_id AND s.rn = 1),
       prev AS (SELECT m.* FROM mfn_rate m JOIN s ON s.snapshot_id = m.snapshot_id AND s.rn = 2)
  SELECT b.bom_id, b.line_id, b.name, cur.hts_code, cur.territory, prev.rate_pct AS old_rate, cur.rate_pct AS new_rate
  FROM cur JOIN prev USING (hts_code, territory)
  JOIN bom_line b ON b.hts_code = cur.hts_code
  WHERE cur.rate_pct IS DISTINCT FROM prev.rate_pct;
