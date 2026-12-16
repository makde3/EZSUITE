-- =============================================================================
-- EZ Suite — création d'entreprise à l'onboarding
-- Dépend de 001_ez_suite_core_schema.sql
--
-- L'insertion directe dans organizations est refusée par la RLS tant que
-- l'appelant n'est pas membre. Cette RPC SECURITY DEFINER crée, dans la
-- même transaction, l'entreprise, le owner et les quatre activités.
-- =============================================================================

DO $preflight$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'auth.uid() est requis (Supabase)';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.create_organization_onboarding(
  p_name text,
  p_slug text
)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org public.organizations;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentification requise'
      USING ERRCODE = '42501';
  END IF;

  IF p_name IS NULL
     OR p_name <> btrim(p_name)
     OR char_length(p_name) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Nom d''entreprise invalide'
      USING ERRCODE = '22023';
  END IF;

  IF p_slug IS NULL
     OR p_slug <> btrim(p_slug)
     OR p_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
     OR char_length(p_slug) NOT BETWEEN 2 AND 63 THEN
    RAISE EXCEPTION 'Identifiant d''entreprise invalide'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.organizations (name, slug)
  VALUES (p_name, p_slug)
  RETURNING * INTO v_org;

  -- Le trigger handle_new_organization insère déjà le créateur.
  -- ON CONFLICT garde cette RPC correcte si ce trigger est absent.
  INSERT INTO public.org_members (organization_id, user_id, role)
  VALUES (v_org.id, v_uid, 'owner')
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  INSERT INTO public.activities (organization_id, code, name, channel_type)
  VALUES
    (v_org.id, 'voix', 'Voix', 'voice'),
    (v_org.id, 'chat', 'Chat', 'chat'),
    (v_org.id, 'mail', 'Mail', 'email'),
    (v_org.id, 'back-office', 'Back-Office', 'backoffice');

  RETURN v_org;
END;
$$;

COMMENT ON FUNCTION public.create_organization_onboarding(text, text) IS
  'Onboarding : crée l''organisation, le owner (auth.uid()) et les activités Voix, Chat, Mail, Back-Office.';

REVOKE ALL ON FUNCTION public.create_organization_onboarding(text, text)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_organization_onboarding(text, text)
TO authenticated;

DO $assert$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'create_organization_onboarding'
      AND p.prosecdef
  ) THEN
    RAISE EXCEPTION 'create_organization_onboarding doit être SECURITY DEFINER';
  END IF;
END
$assert$;
