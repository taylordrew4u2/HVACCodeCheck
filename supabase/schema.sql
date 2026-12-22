-- HVACCodeCheck.com — Production PostgreSQL Schema (Supabase Permanent Free Tier)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS fault_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand TEXT NOT NULL,
  board_family TEXT,
  equipment_type TEXT NOT NULL CHECK (equipment_type IN ('furnace', 'ac', 'heat_pump', 'mini_split')),
  code_display TEXT NOT NULL,
  code_slug TEXT NOT NULL,
  meaning TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('diy_safe', 'pro_recommended', 'critical_safety')),
  safe_first_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  likely_parts JSONB NOT NULL DEFAULT '[]'::jsonb,
  safety_warning TEXT,
  oem_citation TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (brand, equipment_type, code_slug)
);

CREATE INDEX IF NOT EXISTS idx_fault_codes_brand_slug ON fault_codes (brand, code_slug);

CREATE TABLE IF NOT EXISTS city_cost_benchmarks (
  id SERIAL PRIMARY KEY,
  state_slug TEXT NOT NULL,
  city_slug TEXT NOT NULL,
  city_display TEXT NOT NULL,
  state_display TEXT NOT NULL,
  zip_prefixes TEXT[] NOT NULL,
  service_type TEXT NOT NULL CHECK (service_type IN ('ac-replacement', 'furnace-replacement', 'heat-pump-install')),
  range_low_usd INT NOT NULL,
  range_high_usd INT NOT NULL,
  key_price_drivers JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (service_type, state_slug, city_slug)
);

CREATE INDEX IF NOT EXISTS idx_city_benchmarks_lookup ON city_cost_benchmarks (service_type, state_slug, city_slug);

CREATE TABLE IF NOT EXISTS quote_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  access_token TEXT UNIQUE NOT NULL,
  zip_code TEXT,
  home_sqft INT,
  extracted_quote JSONB NOT NULL,
  audit_result JSONB NOT NULL,
  scope_score INT NOT NULL CHECK (scope_score >= 0 AND scope_score <= 100),
  score_deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_paid BOOLEAN NOT NULL DEFAULT FALSE,
  stripe_session_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '30 days'
);

CREATE INDEX IF NOT EXISTS idx_quote_audits_token ON quote_audits (access_token);

CREATE TABLE IF NOT EXISTS call_conversions (
  id SERIAL PRIMARY KEY,
  network TEXT NOT NULL,
  subid TEXT,
  payout_usd NUMERIC(10,2),
  call_status TEXT,
  received_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE fault_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_cost_benchmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE quote_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_conversions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read fault_codes" ON fault_codes;
CREATE POLICY "Public read fault_codes" ON fault_codes FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read city_cost_benchmarks" ON city_cost_benchmarks;
CREATE POLICY "Public read city_cost_benchmarks" ON city_cost_benchmarks FOR SELECT USING (true);

INSERT INTO storage.buckets (id, name, public)
VALUES ('quote-uploads', 'quote-uploads', false)
ON CONFLICT (id) DO NOTHING;
