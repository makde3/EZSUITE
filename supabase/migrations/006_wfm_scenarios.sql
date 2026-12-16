-- Prévision & WFM : un scénario de dimensionnement par organisation.
-- Le client n'utilise pas la service role. RLS activé et forcé.

CREATE TABLE IF NOT EXISTS public.wfm_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  name text NOT NULL DEFAULT 'Plan par défaut',
  horizon_months integer NOT NULL DEFAULT 1,
  forecast_model text NOT NULL DEFAULT 'seasonal',
  queue_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  event_adjustments jsonb NOT NULL DEFAULT '[]'::jsonb,
  manual_fte_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wfm_scenarios_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 120
  ),
  CONSTRAINT wfm_scenarios_horizon_chk CHECK (horizon_months IN (1, 3, 6, 12)),
  CONSTRAINT wfm_scenarios_model_chk CHECK (
    forecast_model IN ('auto', 'seasonal', 'ml', 'hybrid')
  ),
  CONSTRAINT wfm_scenarios_queue_params_chk CHECK (jsonb_typeof(queue_params) = 'object'),
  CONSTRAINT wfm_scenarios_events_chk CHECK (jsonb_typeof(event_adjustments) = 'array'),
  CONSTRAINT wfm_scenarios_overrides_chk CHECK (jsonb_typeof(manual_fte_overrides) = 'object'),
  CONSTRAINT wfm_scenarios_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE CASCADE,
  CONSTRAINT wfm_scenarios_org_name_key UNIQUE (organization_id, name)
);

COMMENT ON TABLE public.wfm_scenarios IS
  'Scénario de prévision : horizon, modèle, paramètres de file, événements et ETP saisis.';

CREATE INDEX IF NOT EXISTS wfm_scenarios_org_idx
  ON public.wfm_scenarios (organization_id);

DROP TRIGGER IF EXISTS wfm_scenarios_set_updated_at ON public.wfm_scenarios;
CREATE TRIGGER wfm_scenarios_set_updated_at
  BEFORE UPDATE ON public.wfm_scenarios
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.wfm_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wfm_scenarios FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wfm_scenarios_select ON public.wfm_scenarios;
DROP POLICY IF EXISTS wfm_scenarios_insert ON public.wfm_scenarios;
DROP POLICY IF EXISTS wfm_scenarios_update ON public.wfm_scenarios;
DROP POLICY IF EXISTS wfm_scenarios_delete ON public.wfm_scenarios;

CREATE POLICY wfm_scenarios_select ON public.wfm_scenarios
  FOR SELECT TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));

CREATE POLICY wfm_scenarios_insert ON public.wfm_scenarios
  FOR INSERT TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));

CREATE POLICY wfm_scenarios_update ON public.wfm_scenarios
  FOR UPDATE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));

CREATE POLICY wfm_scenarios_delete ON public.wfm_scenarios
  FOR DELETE TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()));

REVOKE ALL ON TABLE public.wfm_scenarios FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.wfm_scenarios TO authenticated;
