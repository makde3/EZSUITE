-- =============================================================================
-- EZ Suite — Data Hub, ingestion
-- Dépend de 001_ez_suite_core_schema.sql
--
-- Les fichiers sont parsés dans le navigateur. Ces RPC reçoivent un lot JSON
-- déjà tabulaire et écrivent de façon atomique :
--   agents manquants (needs_completion), faits en UPSERT, ligne d'import_batches.
-- Un temps d'état répété sur chaque skill du jour est remis à zéro sauf sur
-- la première ligne du couple (date, employee_code), dans l'ordre du lot.
-- =============================================================================

DO $preflight$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL OR to_regprocedure('auth.jwt()') IS NULL THEN
    RAISE EXCEPTION 'auth.uid() et auth.jwt() sont requis (Supabase)';
  END IF;
END
$preflight$;

CREATE TYPE public.import_grain AS ENUM (
  'agent_daily',
  'queue_daily'
);

COMMENT ON TYPE public.import_grain IS
  'Grain d''un modèle de mapping : fait agent ou fait de file.';

-- -----------------------------------------------------------------------------
-- Modèles de mapping et clés d'API
-- -----------------------------------------------------------------------------

CREATE TABLE public.import_mapping_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  name text NOT NULL,
  grain public.import_grain NOT NULL,
  mapping_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  deduplicate_state_times boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_mapping_templates_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 80
  ),
  CONSTRAINT import_mapping_templates_json_chk CHECK (
    jsonb_typeof(mapping_json) = 'object'
  ),
  CONSTRAINT import_mapping_templates_org_name_key UNIQUE (organization_id, name),
  CONSTRAINT import_mapping_templates_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.import_mapping_templates IS
  'Mapping de colonnes réutilisable. deduplicate_state_times indique que le temps loggé, disponible et auxiliaire est un total journée répété sur chaque skill.';

COMMENT ON COLUMN public.import_mapping_templates.mapping_json IS
  'Objet { champ_cible: en-tête_fichier }. Les champs cibles sont ceux des RPC d''ingestion.';

CREATE INDEX import_mapping_templates_org_grain_idx
  ON public.import_mapping_templates (organization_id, grain, name);

CREATE TABLE public.org_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  name text NOT NULL,
  key_hash text NOT NULL,
  key_prefix text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_api_keys_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 80
  ),
  CONSTRAINT org_api_keys_hash_chk CHECK (
    key_hash ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT org_api_keys_prefix_chk CHECK (
    key_prefix = btrim(key_prefix)
    AND char_length(key_prefix) BETWEEN 8 AND 24
  ),
  CONSTRAINT org_api_keys_hash_key UNIQUE (key_hash),
  CONSTRAINT org_api_keys_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.org_api_keys IS
  'Clés d''ingestion. Seul le hash SHA-256 est stocké. La valeur en clair n''est montrée qu''à la création, côté client.';

COMMENT ON COLUMN public.org_api_keys.key_prefix IS
  'Préfixe affichable, par exemple ez_live_ab12cd34, pour reconnaître une clé sans la révéler.';

CREATE INDEX org_api_keys_org_created_idx
  ON public.org_api_keys (organization_id, created_at DESC);

-- La purge d'organisation doit retirer ces tables avant le contrôle des FK.
CREATE OR REPLACE FUNCTION public.purge_organization_children()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF TG_OP IS DISTINCT FROM 'DELETE' THEN
    RAISE EXCEPTION 'purge_organization_children est une fonction trigger';
  END IF;

  PERFORM set_config('ez.purging_organization', 'on', true);

  DELETE FROM public.import_mapping_templates WHERE organization_id = OLD.id;
  DELETE FROM public.org_api_keys WHERE organization_id = OLD.id;
  DELETE FROM public.fact_agent_daily WHERE organization_id = OLD.id;
  DELETE FROM public.fact_queue_daily WHERE organization_id = OLD.id;
  DELETE FROM public.import_batches WHERE organization_id = OLD.id;
  DELETE FROM public.agent_absences WHERE organization_id = OLD.id;
  DELETE FROM public.agent_assignments WHERE organization_id = OLD.id;
  DELETE FROM public.agent_skills WHERE organization_id = OLD.id;
  DELETE FROM public.org_kpi_settings WHERE organization_id = OLD.id;
  DELETE FROM public.kpi_definitions WHERE organization_id = OLD.id;
  DELETE FROM public.agents WHERE organization_id = OLD.id;
  DELETE FROM public.skills WHERE organization_id = OLD.id;
  DELETE FROM public.activities WHERE organization_id = OLD.id;
  DELETE FROM public.teams WHERE organization_id = OLD.id;
  DELETE FROM public.org_members WHERE organization_id = OLD.id;

  PERFORM set_config('ez.purging_organization', 'off', true);

  RETURN OLD;
END;
$$;

CREATE TRIGGER trg_import_mapping_templates_00_immutable
  BEFORE UPDATE ON public.import_mapping_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_tenant_key_immutability();

CREATE OR REPLACE FUNCTION public.enforce_api_key_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP IS DISTINCT FROM 'UPDATE' THEN
    RAISE EXCEPTION 'enforce_api_key_identity est une fonction trigger';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.key_hash IS DISTINCT FROM OLD.key_hash
     OR NEW.key_prefix IS DISTINCT FROM OLD.key_prefix
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'L''identité d''une clé API est immuable';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_org_api_keys_00_identity
  BEFORE UPDATE ON public.org_api_keys
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_api_key_identity();

-- -----------------------------------------------------------------------------
-- Aides de parsing (non exposées aux rôles client)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.parse_iso_date(p_value text, p_ord integer)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_date date;
BEGIN
  IF p_value IS NULL OR btrim(p_value) !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Ligne % : date invalide', p_ord
      USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_date := btrim(p_value)::date;
  EXCEPTION
    WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'Ligne % : date invalide', p_ord
        USING ERRCODE = '22023';
  END;

  IF to_char(v_date, 'YYYY-MM-DD') IS DISTINCT FROM btrim(p_value) THEN
    RAISE EXCEPTION 'Ligne % : date invalide', p_ord
      USING ERRCODE = '22023';
  END IF;

  RETURN v_date;
END;
$$;

CREATE OR REPLACE FUNCTION public.ingest_nonneg_int(
  p_elem jsonb,
  p_key text,
  p_ord integer
)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v_number numeric;
BEGIN
  IF p_elem -> p_key IS NULL OR jsonb_typeof(p_elem -> p_key) = 'null' THEN
    RETURN 0;
  END IF;

  IF jsonb_typeof(p_elem -> p_key) NOT IN ('number', 'string') THEN
    RAISE EXCEPTION 'Ligne % : % doit être un nombre', p_ord, p_key
      USING ERRCODE = '22023';
  END IF;

  v_raw := btrim(p_elem ->> p_key);

  IF v_raw !~ '^\d+$' THEN
    RAISE EXCEPTION 'Ligne % : % doit être un entier positif ou nul', p_ord, p_key
      USING ERRCODE = '22023';
  END IF;

  v_number := v_raw::numeric;

  IF v_number > 2147483647 THEN
    RAISE EXCEPTION 'Ligne % : % dépasse la limite d''un entier', p_ord, p_key
      USING ERRCODE = '22023';
  END IF;

  RETURN v_number::integer;
END;
$$;

CREATE OR REPLACE FUNCTION public.ingest_nonneg_numeric(
  p_elem jsonb,
  p_key text,
  p_ord integer
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v_number numeric;
BEGIN
  IF p_elem -> p_key IS NULL OR jsonb_typeof(p_elem -> p_key) = 'null' THEN
    RETURN 0;
  END IF;

  IF jsonb_typeof(p_elem -> p_key) NOT IN ('number', 'string') THEN
    RAISE EXCEPTION 'Ligne % : % doit être un nombre', p_ord, p_key
      USING ERRCODE = '22023';
  END IF;

  v_raw := btrim(p_elem ->> p_key);

  IF v_raw !~ '^\d+(\.\d+)?$' THEN
    RAISE EXCEPTION 'Ligne % : % doit être un nombre positif ou nul', p_ord, p_key
      USING ERRCODE = '22023';
  END IF;

  v_number := v_raw::numeric;

  IF v_number > 9999999999 THEN
    RAISE EXCEPTION 'Ligne % : % est trop grand', p_ord, p_key
      USING ERRCODE = '22023';
  END IF;

  RETURN v_number;
END;
$$;

CREATE OR REPLACE FUNCTION public.ingest_metrics_object(
  p_elem jsonb,
  p_ord integer
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
BEGIN
  IF p_elem -> 'custom_metrics' IS NULL
     OR jsonb_typeof(p_elem -> 'custom_metrics') = 'null' THEN
    RETURN '{}'::jsonb;
  END IF;

  IF jsonb_typeof(p_elem -> 'custom_metrics') <> 'object' THEN
    RAISE EXCEPTION 'Ligne % : custom_metrics doit être un objet', p_ord
      USING ERRCODE = '22023';
  END IF;

  RETURN p_elem -> 'custom_metrics';
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_ingest_access(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'Organisation manquante'
      USING ERRCODE = '22023';
  END IF;

  IF coalesce(auth.jwt() ->> 'role', '') = 'service_role' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.organizations AS o
      WHERE o.id = p_org_id
    ) THEN
      RAISE EXCEPTION 'Organisation introuvable'
        USING ERRCODE = '23503';
    END IF;

    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.org_members AS om
    WHERE om.organization_id = p_org_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'admin', 'manager')
  ) THEN
    RAISE EXCEPTION 'Droits insuffisants pour importer dans cette organisation'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_ingest_access(uuid) IS
  'Autorise un owner, admin ou manager de l''organisation, ou le service_role utilisé par la route API.';

CREATE OR REPLACE FUNCTION public.assert_import_source(
  p_source_type text,
  p_file_name text
)
RETURNS public.import_source
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_source public.import_source;
  v_file text := NULLIF(btrim(p_file_name), '');
BEGIN
  IF p_source_type IS NULL OR p_source_type NOT IN ('csv', 'manual', 'api') THEN
    RAISE EXCEPTION 'source_type invalide'
      USING ERRCODE = '22023';
  END IF;

  v_source := p_source_type::public.import_source;

  IF v_source = 'csv' AND v_file IS NULL THEN
    RAISE EXCEPTION 'Un import CSV exige un nom de fichier'
      USING ERRCODE = '22023';
  END IF;

  RETURN v_source;
END;
$$;

-- -----------------------------------------------------------------------------
-- Ingestion agent : Date x Agent x Skill
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.ingest_agent_daily_batch(
  p_org_id uuid,
  p_rows jsonb,
  p_deduplicate_state_times boolean,
  p_source_type text,
  p_file_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_source public.import_source;
  v_file text := NULLIF(btrim(p_file_name), '');
  v_count integer;
  v_created integer := 0;
  v_missing text;
  v_bad integer;
BEGIN
  PERFORM public.assert_ingest_access(p_org_id);
  v_source := public.assert_import_source(p_source_type, p_file_name);

  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Le lot doit être un tableau JSON'
      USING ERRCODE = '22023';
  END IF;

  v_count := jsonb_array_length(p_rows);

  IF v_count < 1 THEN
    RAISE EXCEPTION 'Le lot est vide'
      USING ERRCODE = '22023';
  END IF;

  IF v_count > 10000 THEN
    RAISE EXCEPTION 'Le lot dépasse 10 000 lignes'
      USING ERRCODE = '22023';
  END IF;

  DROP TABLE IF EXISTS pg_temp.ingest_agent_stage;

  CREATE TEMP TABLE ingest_agent_stage (
    ord integer PRIMARY KEY,
    employee_code text NOT NULL,
    full_name text,
    skill_code text NOT NULL,
    metric_date date NOT NULL,
    handled_count integer NOT NULL,
    talk_time_sec integer NOT NULL,
    hold_time_sec integer NOT NULL,
    acw_time_sec integer NOT NULL,
    logged_time_sec integer NOT NULL,
    available_time_sec integer NOT NULL,
    aux_time_sec integer NOT NULL,
    transfers_count integer NOT NULL,
    fcr_count integer NOT NULL,
    csat_score_sum numeric(14, 4) NOT NULL,
    csat_responses_count integer NOT NULL,
    qa_score_sum numeric(14, 4) NOT NULL,
    qa_eval_count integer NOT NULL,
    custom_metrics jsonb NOT NULL
  ) ON COMMIT DROP;

  INSERT INTO pg_temp.ingest_agent_stage (
    ord,
    employee_code,
    full_name,
    skill_code,
    metric_date,
    handled_count,
    talk_time_sec,
    hold_time_sec,
    acw_time_sec,
    logged_time_sec,
    available_time_sec,
    aux_time_sec,
    transfers_count,
    fcr_count,
    csat_score_sum,
    csat_responses_count,
    qa_score_sum,
    qa_eval_count,
    custom_metrics
  )
  SELECT
    t.ord::integer,
    btrim(t.elem ->> 'employee_code'),
    NULLIF(btrim(t.elem ->> 'full_name'), ''),
    btrim(t.elem ->> 'skill_code'),
    public.parse_iso_date(t.elem ->> 'date', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'handled_count', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'talk_time_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'hold_time_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'acw_time_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'logged_time_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'available_time_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'aux_time_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'transfers_count', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'fcr_count', t.ord::integer),
    public.ingest_nonneg_numeric(t.elem, 'csat_score_sum', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'csat_responses_count', t.ord::integer),
    public.ingest_nonneg_numeric(t.elem, 'qa_score_sum', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'qa_eval_count', t.ord::integer),
    public.ingest_metrics_object(t.elem, t.ord::integer)
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(elem, ord)
  WHERE jsonb_typeof(t.elem) = 'object';

  IF (SELECT count(*) FROM pg_temp.ingest_agent_stage) <> v_count THEN
    RAISE EXCEPTION 'Chaque élément du lot doit être un objet JSON'
      USING ERRCODE = '22023';
  END IF;

  SELECT s.ord
    INTO v_bad
  FROM pg_temp.ingest_agent_stage AS s
  WHERE char_length(s.employee_code) NOT BETWEEN 1 AND 64
     OR char_length(s.skill_code) NOT BETWEEN 1 AND 64
     OR char_length(coalesce(s.full_name, '')) > 200
  ORDER BY s.ord
  LIMIT 1;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Ligne % : code agent, code compétence ou nom hors limites', v_bad
      USING ERRCODE = '22023';
  END IF;

  IF p_deduplicate_state_times THEN
    UPDATE pg_temp.ingest_agent_stage AS s
    SET
      logged_time_sec = 0,
      available_time_sec = 0,
      aux_time_sec = 0
    WHERE s.ord <> (
      SELECT min(first_row.ord)
      FROM pg_temp.ingest_agent_stage AS first_row
      WHERE first_row.metric_date = s.metric_date
        AND first_row.employee_code = s.employee_code
    );
  END IF;

  WITH inserted AS (
    INSERT INTO public.agents (
      organization_id,
      employee_code,
      full_name,
      status,
      needs_completion
    )
    SELECT
      p_org_id,
      src.employee_code,
      coalesce(src.full_name, src.employee_code),
      'active',
      true
    FROM (
      SELECT DISTINCT ON (s.employee_code)
        s.employee_code,
        s.full_name
      FROM pg_temp.ingest_agent_stage AS s
      ORDER BY s.employee_code, (s.full_name IS NULL), s.ord
    ) AS src
    ON CONFLICT (organization_id, employee_code) DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::integer
    INTO v_created
  FROM inserted;

  SELECT string_agg(DISTINCT s.skill_code, ', ' ORDER BY s.skill_code)
    INTO v_missing
  FROM pg_temp.ingest_agent_stage AS s
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.skills AS k
    WHERE k.organization_id = p_org_id
      AND k.code = s.skill_code
  );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Compétences inconnues : %', v_missing
      USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.fact_agent_daily (
    organization_id,
    "date",
    agent_id,
    skill_id,
    handled_count,
    talk_time_sec,
    hold_time_sec,
    acw_time_sec,
    logged_time_sec,
    available_time_sec,
    aux_time_sec,
    transfers_count,
    fcr_count,
    csat_score_sum,
    csat_responses_count,
    qa_score_sum,
    qa_eval_count,
    custom_metrics
  )
  SELECT
    p_org_id,
    s.metric_date,
    a.id,
    k.id,
    sum(s.handled_count)::integer,
    sum(s.talk_time_sec)::integer,
    sum(s.hold_time_sec)::integer,
    sum(s.acw_time_sec)::integer,
    sum(s.logged_time_sec)::integer,
    sum(s.available_time_sec)::integer,
    sum(s.aux_time_sec)::integer,
    sum(s.transfers_count)::integer,
    sum(s.fcr_count)::integer,
    sum(s.csat_score_sum),
    sum(s.csat_responses_count)::integer,
    sum(s.qa_score_sum),
    sum(s.qa_eval_count)::integer,
    (array_agg(s.custom_metrics ORDER BY s.ord DESC))[1]
  FROM pg_temp.ingest_agent_stage AS s
  JOIN public.agents AS a
    ON a.organization_id = p_org_id
   AND a.employee_code = s.employee_code
  JOIN public.skills AS k
    ON k.organization_id = p_org_id
   AND k.code = s.skill_code
  GROUP BY s.metric_date, a.id, k.id
  ON CONFLICT (organization_id, "date", agent_id, skill_id)
  DO UPDATE SET
    handled_count = EXCLUDED.handled_count,
    talk_time_sec = EXCLUDED.talk_time_sec,
    hold_time_sec = EXCLUDED.hold_time_sec,
    acw_time_sec = EXCLUDED.acw_time_sec,
    logged_time_sec = EXCLUDED.logged_time_sec,
    available_time_sec = EXCLUDED.available_time_sec,
    aux_time_sec = EXCLUDED.aux_time_sec,
    transfers_count = EXCLUDED.transfers_count,
    fcr_count = EXCLUDED.fcr_count,
    csat_score_sum = EXCLUDED.csat_score_sum,
    csat_responses_count = EXCLUDED.csat_responses_count,
    qa_score_sum = EXCLUDED.qa_score_sum,
    qa_eval_count = EXCLUDED.qa_eval_count,
    custom_metrics = EXCLUDED.custom_metrics;

  INSERT INTO public.import_batches (
    organization_id,
    source_type,
    file_name,
    rows_processed,
    agents_auto_created
  )
  VALUES (
    p_org_id,
    v_source,
    v_file,
    v_count,
    v_created
  );

  RETURN jsonb_build_object(
    'rows_processed', v_count,
    'agents_auto_created', v_created
  );
END;
$$;

COMMENT ON FUNCTION public.ingest_agent_daily_batch(uuid, jsonb, boolean, text, text) IS
  'UPSERT atomique du grain Date x Agent x Skill. Crée les agents inconnus avec needs_completion. Si p_deduplicate_state_times, seul le premier skill du couple date + matricule conserve les temps d''état.';

-- -----------------------------------------------------------------------------
-- Ingestion file : Date x Skill
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.ingest_queue_daily_batch(
  p_org_id uuid,
  p_rows jsonb,
  p_source_type text,
  p_file_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_source public.import_source;
  v_file text := NULLIF(btrim(p_file_name), '');
  v_count integer;
  v_missing text;
  v_bad integer;
BEGIN
  PERFORM public.assert_ingest_access(p_org_id);
  v_source := public.assert_import_source(p_source_type, p_file_name);

  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Le lot doit être un tableau JSON'
      USING ERRCODE = '22023';
  END IF;

  v_count := jsonb_array_length(p_rows);

  IF v_count < 1 THEN
    RAISE EXCEPTION 'Le lot est vide'
      USING ERRCODE = '22023';
  END IF;

  IF v_count > 10000 THEN
    RAISE EXCEPTION 'Le lot dépasse 10 000 lignes'
      USING ERRCODE = '22023';
  END IF;

  DROP TABLE IF EXISTS pg_temp.ingest_queue_stage;

  CREATE TEMP TABLE ingest_queue_stage (
    ord integer PRIMARY KEY,
    skill_code text NOT NULL,
    metric_date date NOT NULL,
    offered_count integer NOT NULL,
    handled_count integer NOT NULL,
    abandoned_count integer NOT NULL,
    sla_answered_count integer NOT NULL,
    sla_threshold_sec integer,
    wait_time_total_sec integer NOT NULL,
    backlog_count integer NOT NULL,
    reopened_count integer NOT NULL,
    custom_metrics jsonb NOT NULL
  ) ON COMMIT DROP;

  INSERT INTO pg_temp.ingest_queue_stage (
    ord,
    skill_code,
    metric_date,
    offered_count,
    handled_count,
    abandoned_count,
    sla_answered_count,
    sla_threshold_sec,
    wait_time_total_sec,
    backlog_count,
    reopened_count,
    custom_metrics
  )
  SELECT
    t.ord::integer,
    btrim(t.elem ->> 'skill_code'),
    public.parse_iso_date(t.elem ->> 'date', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'offered_count', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'handled_count', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'abandoned_count', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'sla_answered_count', t.ord::integer),
    CASE
      WHEN t.elem -> 'sla_threshold_sec' IS NULL
        OR jsonb_typeof(t.elem -> 'sla_threshold_sec') = 'null' THEN NULL
      ELSE public.ingest_nonneg_int(t.elem, 'sla_threshold_sec', t.ord::integer)
    END,
    public.ingest_nonneg_int(t.elem, 'wait_time_total_sec', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'backlog_count', t.ord::integer),
    public.ingest_nonneg_int(t.elem, 'reopened_count', t.ord::integer),
    public.ingest_metrics_object(t.elem, t.ord::integer)
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(elem, ord)
  WHERE jsonb_typeof(t.elem) = 'object';

  IF (SELECT count(*) FROM pg_temp.ingest_queue_stage) <> v_count THEN
    RAISE EXCEPTION 'Chaque élément du lot doit être un objet JSON'
      USING ERRCODE = '22023';
  END IF;

  SELECT s.ord
    INTO v_bad
  FROM pg_temp.ingest_queue_stage AS s
  WHERE char_length(s.skill_code) NOT BETWEEN 1 AND 64
  ORDER BY s.ord
  LIMIT 1;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Ligne % : code compétence hors limites', v_bad
      USING ERRCODE = '22023';
  END IF;

  SELECT string_agg(DISTINCT s.skill_code, ', ' ORDER BY s.skill_code)
    INTO v_missing
  FROM pg_temp.ingest_queue_stage AS s
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.skills AS k
    WHERE k.organization_id = p_org_id
      AND k.code = s.skill_code
  );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Compétences inconnues : %', v_missing
      USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.fact_queue_daily (
    organization_id,
    "date",
    skill_id,
    offered_count,
    handled_count,
    abandoned_count,
    sla_answered_count,
    sla_threshold_sec,
    wait_time_total_sec,
    backlog_count,
    reopened_count,
    custom_metrics
  )
  SELECT
    p_org_id,
    s.metric_date,
    k.id,
    sum(s.offered_count)::integer,
    sum(s.handled_count)::integer,
    sum(s.abandoned_count)::integer,
    sum(s.sla_answered_count)::integer,
    coalesce(
      (array_agg(s.sla_threshold_sec ORDER BY s.ord DESC) FILTER (WHERE s.sla_threshold_sec IS NOT NULL))[1],
      20
    ),
    sum(s.wait_time_total_sec)::integer,
    (array_agg(s.backlog_count ORDER BY s.ord DESC))[1],
    sum(s.reopened_count)::integer,
    (array_agg(s.custom_metrics ORDER BY s.ord DESC))[1]
  FROM pg_temp.ingest_queue_stage AS s
  JOIN public.skills AS k
    ON k.organization_id = p_org_id
   AND k.code = s.skill_code
  GROUP BY s.metric_date, k.id
  ON CONFLICT (organization_id, "date", skill_id)
  DO UPDATE SET
    offered_count = EXCLUDED.offered_count,
    handled_count = EXCLUDED.handled_count,
    abandoned_count = EXCLUDED.abandoned_count,
    sla_answered_count = EXCLUDED.sla_answered_count,
    sla_threshold_sec = EXCLUDED.sla_threshold_sec,
    wait_time_total_sec = EXCLUDED.wait_time_total_sec,
    backlog_count = EXCLUDED.backlog_count,
    reopened_count = EXCLUDED.reopened_count,
    custom_metrics = EXCLUDED.custom_metrics;

  INSERT INTO public.import_batches (
    organization_id,
    source_type,
    file_name,
    rows_processed,
    agents_auto_created
  )
  VALUES (
    p_org_id,
    v_source,
    v_file,
    v_count,
    0
  );

  RETURN jsonb_build_object(
    'rows_processed', v_count,
    'agents_auto_created', 0
  );
END;
$$;

COMMENT ON FUNCTION public.ingest_queue_daily_batch(uuid, jsonb, text, text) IS
  'UPSERT atomique du grain Date x Skill. backlog_count, stock non additif, retient la dernière ligne du lot. sla_threshold_sec absent reste à 20.';

-- -----------------------------------------------------------------------------
-- Droits
-- -----------------------------------------------------------------------------

REVOKE ALL ON TABLE
  public.import_mapping_templates,
  public.org_api_keys
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.import_mapping_templates,
  public.org_api_keys
TO authenticated;

GRANT ALL ON TABLE
  public.import_mapping_templates,
  public.org_api_keys
TO service_role;

REVOKE ALL ON FUNCTION
  public.parse_iso_date(text, integer),
  public.ingest_nonneg_int(jsonb, text, integer),
  public.ingest_nonneg_numeric(jsonb, text, integer),
  public.ingest_metrics_object(jsonb, integer),
  public.assert_ingest_access(uuid),
  public.assert_import_source(text, text),
  public.ingest_agent_daily_batch(uuid, jsonb, boolean, text, text),
  public.ingest_queue_daily_batch(uuid, jsonb, text, text),
  public.enforce_api_key_identity()
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.ingest_agent_daily_batch(uuid, jsonb, boolean, text, text),
  public.ingest_queue_daily_batch(uuid, jsonb, text, text)
TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.enforce_api_key_identity()
TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------

ALTER TABLE public.import_mapping_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_mapping_templates FORCE ROW LEVEL SECURITY;

CREATE POLICY import_mapping_templates_select
  ON public.import_mapping_templates
  FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));

CREATE POLICY import_mapping_templates_insert
  ON public.import_mapping_templates
  FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));

CREATE POLICY import_mapping_templates_update
  ON public.import_mapping_templates
  FOR UPDATE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));

CREATE POLICY import_mapping_templates_delete
  ON public.import_mapping_templates
  FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_writable_org_ids()));

ALTER TABLE public.org_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_api_keys FORCE ROW LEVEL SECURITY;

CREATE POLICY org_api_keys_select
  ON public.org_api_keys
  FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_api_keys_insert
  ON public.org_api_keys
  FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_api_keys_update
  ON public.org_api_keys
  FOR UPDATE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_api_keys_delete
  ON public.org_api_keys
  FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()));

DO $assert$
DECLARE
  v_tables text[] := ARRAY[
    'import_mapping_templates',
    'org_api_keys'
  ];
  v_missing text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname)
    INTO v_missing
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY (v_tables)
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

  IF v_missing IS NOT NULL OR (
    SELECT count(*)
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname = ANY (v_tables)
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) <> 2 THEN
    RAISE EXCEPTION 'RLS FORCE absente sur les tables Data Hub';
  END IF;

  IF (
    SELECT count(*)
    FROM pg_policy AS p
    JOIN pg_class AS c ON c.oid = p.polrelid
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = ANY (v_tables)
  ) <> 8 THEN
    RAISE EXCEPTION 'Policies RLS Data Hub incomplètes';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'ingest_agent_daily_batch'
      AND p.prosecdef
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'ingest_queue_daily_batch'
      AND p.prosecdef
  ) THEN
    RAISE EXCEPTION 'Les RPC d''ingestion doivent être SECURITY DEFINER';
  END IF;
END
$assert$;
