-- =============================================================================
-- EZ Suite — module People (ETP, plannings, fériés, démarque)
-- Dépend de 001_ez_suite_core_schema.sql
-- =============================================================================

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS employee_prefix text NOT NULL DEFAULT 'AGT-',
  ADD COLUMN IF NOT EXISTS standard_day_hours numeric(4, 2) NOT NULL DEFAULT 7.5;

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_employee_prefix_chk,
  DROP CONSTRAINT IF EXISTS organizations_standard_day_hours_chk;

ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_employee_prefix_chk CHECK (
    employee_prefix = btrim(employee_prefix)
    AND char_length(employee_prefix) BETWEEN 1 AND 16
  ),
  ADD CONSTRAINT organizations_standard_day_hours_chk CHECK (
    standard_day_hours > 0
    AND standard_day_hours <= 24
  );

ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS code text;

ALTER TABLE public.teams
  DROP CONSTRAINT IF EXISTS teams_code_chk,
  DROP CONSTRAINT IF EXISTS teams_org_code_key;

ALTER TABLE public.teams
  ADD CONSTRAINT teams_code_chk CHECK (
    code IS NULL
    OR (
      code = btrim(code)
      AND char_length(code) BETWEEN 1 AND 32
    )
  ),
  ADD CONSTRAINT teams_org_code_key UNIQUE (organization_id, code);

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS site text,
  ADD COLUMN IF NOT EXISTS contract_type text NOT NULL DEFAULT 'CDI',
  ADD COLUMN IF NOT EXISTS entry_date date,
  ADD COLUMN IF NOT EXISTS productive_rate integer NOT NULL DEFAULT 100;

ALTER TABLE public.agents
  DROP CONSTRAINT IF EXISTS agents_site_chk,
  DROP CONSTRAINT IF EXISTS agents_contract_type_chk,
  DROP CONSTRAINT IF EXISTS agents_productive_rate_chk;

ALTER TABLE public.agents
  ADD CONSTRAINT agents_site_chk CHECK (
    site IS NULL
    OR (
      site = btrim(site)
      AND char_length(site) BETWEEN 1 AND 120
    )
  ),
  ADD CONSTRAINT agents_contract_type_chk CHECK (
    contract_type = btrim(contract_type)
    AND char_length(contract_type) BETWEEN 1 AND 32
  ),
  ADD CONSTRAINT agents_productive_rate_chk CHECK (
    productive_rate BETWEEN 0 AND 100
  );

COMMENT ON COLUMN public.agents.productive_rate IS
  'Part productive, en pourcent. 0 pour un manager non productif.';

ALTER TABLE public.agent_absences
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS day_part text NOT NULL DEFAULT 'full';

ALTER TABLE public.agent_absences
  DROP CONSTRAINT IF EXISTS agent_absences_status_chk,
  DROP CONSTRAINT IF EXISTS agent_absences_day_part_chk;

ALTER TABLE public.agent_absences
  ADD CONSTRAINT agent_absences_status_chk CHECK (
    status IN ('approved', 'pending', 'cancelled')
  ),
  ADD CONSTRAINT agent_absences_day_part_chk CHECK (
    day_part IN ('full', 'am', 'pm')
  );

CREATE TABLE IF NOT EXISTS public.org_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  "date" date NOT NULL,
  name text NOT NULL,
  is_unworked boolean NOT NULL DEFAULT true,
  CONSTRAINT org_holidays_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT org_holidays_org_date_key UNIQUE (organization_id, "date"),
  CONSTRAINT org_holidays_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.wfm_activity_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  is_productive boolean NOT NULL DEFAULT false,
  CONSTRAINT wfm_activity_codes_code_chk CHECK (
    code = btrim(code)
    AND char_length(code) BETWEEN 1 AND 32
  ),
  CONSTRAINT wfm_activity_codes_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT wfm_activity_codes_org_code_key UNIQUE (organization_id, code),
  CONSTRAINT wfm_activity_codes_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.wfm_activity_codes IS
  'Codes de poste hors flux (ENT, REU, FORM). is_productive = false alimente la démarque.';

CREATE TABLE IF NOT EXISTS public.agent_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  "date" date NOT NULL,
  shift_code text NOT NULL,
  start_time time,
  end_time time,
  break_start time,
  break_end time,
  intraday_activities jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT agent_schedules_shift_chk CHECK (
    shift_code = btrim(shift_code)
    AND char_length(shift_code) BETWEEN 1 AND 32
  ),
  CONSTRAINT agent_schedules_break_chk CHECK (
    (break_start IS NULL AND break_end IS NULL)
    OR (
      break_start IS NOT NULL
      AND break_end IS NOT NULL
      AND break_end > break_start
    )
  ),
  CONSTRAINT agent_schedules_span_chk CHECK (
    start_time IS NULL
    OR end_time IS NULL
    OR end_time > start_time
  ),
  CONSTRAINT agent_schedules_activities_chk CHECK (
    jsonb_typeof(intraday_activities) = 'array'
  ),
  CONSTRAINT agent_schedules_org_agent_date_key UNIQUE (organization_id, agent_id, "date"),
  CONSTRAINT agent_schedules_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT agent_schedules_agent_same_org_fkey
    FOREIGN KEY (agent_id, organization_id)
    REFERENCES public.agents (id, organization_id)
    ON DELETE RESTRICT
);

COMMENT ON COLUMN public.agent_schedules.intraday_activities IS
  'Tableau JSON [{code, minutes}] de démarque. Les minutes sont converties en heures puis rapportées à standard_day_hours.';

CREATE INDEX IF NOT EXISTS agent_schedules_org_date_idx
  ON public.agent_schedules (organization_id, "date");

ALTER TABLE public.org_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_holidays FORCE ROW LEVEL SECURITY;
ALTER TABLE public.wfm_activity_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wfm_activity_codes FORCE ROW LEVEL SECURITY;
ALTER TABLE public.agent_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_schedules FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_holidays_select ON public.org_holidays;
DROP POLICY IF EXISTS org_holidays_insert ON public.org_holidays;
DROP POLICY IF EXISTS org_holidays_update ON public.org_holidays;
DROP POLICY IF EXISTS org_holidays_delete ON public.org_holidays;
DROP POLICY IF EXISTS wfm_activity_codes_select ON public.wfm_activity_codes;
DROP POLICY IF EXISTS wfm_activity_codes_insert ON public.wfm_activity_codes;
DROP POLICY IF EXISTS wfm_activity_codes_update ON public.wfm_activity_codes;
DROP POLICY IF EXISTS wfm_activity_codes_delete ON public.wfm_activity_codes;
DROP POLICY IF EXISTS agent_schedules_select ON public.agent_schedules;
DROP POLICY IF EXISTS agent_schedules_insert ON public.agent_schedules;
DROP POLICY IF EXISTS agent_schedules_update ON public.agent_schedules;
DROP POLICY IF EXISTS agent_schedules_delete ON public.agent_schedules;

CREATE POLICY org_holidays_select ON public.org_holidays
  FOR SELECT TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));
CREATE POLICY org_holidays_insert ON public.org_holidays
  FOR INSERT TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));
CREATE POLICY org_holidays_update ON public.org_holidays
  FOR UPDATE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));
CREATE POLICY org_holidays_delete ON public.org_holidays
  FOR DELETE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()));

CREATE POLICY wfm_activity_codes_select ON public.wfm_activity_codes
  FOR SELECT TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));
CREATE POLICY wfm_activity_codes_insert ON public.wfm_activity_codes
  FOR INSERT TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));
CREATE POLICY wfm_activity_codes_update ON public.wfm_activity_codes
  FOR UPDATE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));
CREATE POLICY wfm_activity_codes_delete ON public.wfm_activity_codes
  FOR DELETE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()));

CREATE POLICY agent_schedules_select ON public.agent_schedules
  FOR SELECT TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));
CREATE POLICY agent_schedules_insert ON public.agent_schedules
  FOR INSERT TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));
CREATE POLICY agent_schedules_update ON public.agent_schedules
  FOR UPDATE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));
CREATE POLICY agent_schedules_delete ON public.agent_schedules
  FOR DELETE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()));

REVOKE ALL ON TABLE
  public.org_holidays,
  public.wfm_activity_codes,
  public.agent_schedules
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.org_holidays,
  public.wfm_activity_codes,
  public.agent_schedules
TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_agent_schedules(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Le lot de plannings doit être un tableau' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.agent_schedules (
    organization_id,
    agent_id,
    "date",
    shift_code,
    start_time,
    end_time,
    break_start,
    break_end,
    intraday_activities
  )
  SELECT
    r.organization_id,
    r.agent_id,
    r."date",
    r.shift_code,
    r.start_time,
    r.end_time,
    r.break_start,
    r.break_end,
    COALESCE(r.intraday_activities, '[]'::jsonb)
  FROM jsonb_to_recordset(p_rows) AS r (
    organization_id uuid,
    agent_id uuid,
    "date" date,
    shift_code text,
    start_time time,
    end_time time,
    break_start time,
    break_end time,
    intraday_activities jsonb
  )
  ON CONFLICT (organization_id, agent_id, "date") DO UPDATE
  SET
    shift_code = EXCLUDED.shift_code,
    start_time = EXCLUDED.start_time,
    end_time = EXCLUDED.end_time,
    break_start = EXCLUDED.break_start,
    break_end = EXCLUDED.break_end,
    intraday_activities = EXCLUDED.intraday_activities;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_agent_schedules(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_agent_schedules(jsonb) TO authenticated;
