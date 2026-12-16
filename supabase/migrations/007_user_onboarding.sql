-- Copilote d'onboarding : progression par utilisateur et organisation.
-- Le client n'utilise pas la service role. RLS activé et forcé.

CREATE TABLE IF NOT EXISTS public.user_onboarding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  data_hub_imported boolean NOT NULL DEFAULT false,
  people_configured boolean NOT NULL DEFAULT false,
  forecast_generated boolean NOT NULL DEFAULT false,
  plan_adjusted_exported boolean NOT NULL DEFAULT false,
  guide_visible boolean NOT NULL DEFAULT true,
  guide_collapsed boolean NOT NULL DEFAULT false,
  active_tip text,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_onboarding_user_id_fkey
    FOREIGN KEY (user_id)
    REFERENCES auth.users (id)
    ON DELETE CASCADE,
  CONSTRAINT user_onboarding_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE CASCADE,
  CONSTRAINT user_onboarding_user_org_key UNIQUE (user_id, organization_id)
);

COMMENT ON TABLE public.user_onboarding IS
  'Progression du guide pas-à-pas E-Z Suite par utilisateur et organisation.';

CREATE INDEX IF NOT EXISTS user_onboarding_org_idx
  ON public.user_onboarding (organization_id);

CREATE INDEX IF NOT EXISTS user_onboarding_user_idx
  ON public.user_onboarding (user_id);

DROP TRIGGER IF EXISTS user_onboarding_set_updated_at ON public.user_onboarding;
CREATE TRIGGER user_onboarding_set_updated_at
  BEFORE UPDATE ON public.user_onboarding
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_onboarding FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_onboarding_select ON public.user_onboarding;
DROP POLICY IF EXISTS user_onboarding_insert ON public.user_onboarding;
DROP POLICY IF EXISTS user_onboarding_update ON public.user_onboarding;
DROP POLICY IF EXISTS user_onboarding_delete ON public.user_onboarding;

CREATE POLICY user_onboarding_select ON public.user_onboarding
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    AND organization_id IN (SELECT public.get_user_org_ids())
  );

CREATE POLICY user_onboarding_insert ON public.user_onboarding
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND organization_id IN (SELECT public.get_user_org_ids())
  );

CREATE POLICY user_onboarding_update ON public.user_onboarding
  FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    AND organization_id IN (SELECT public.get_user_org_ids())
  )
  WITH CHECK (
    user_id = auth.uid()
    AND organization_id IN (SELECT public.get_user_org_ids())
  );

CREATE POLICY user_onboarding_delete ON public.user_onboarding
  FOR DELETE TO authenticated
  USING (
    user_id = auth.uid()
    AND organization_id IN (SELECT public.get_user_org_ids())
  );

REVOKE ALL ON TABLE public.user_onboarding FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_onboarding TO authenticated;
