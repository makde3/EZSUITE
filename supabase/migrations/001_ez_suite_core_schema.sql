-- =============================================================================
-- EZ Suite — schéma cœur multi-tenant
-- Cible : Supabase / PostgreSQL 15+
--
-- Isolation
--   get_user_org_ids()           lecture (owner, admin, manager, viewer)
--   get_user_writable_org_ids()  écriture opérationnelle (owner, admin, manager)
--   get_user_admin_org_ids()     membres, KPI custom, cibles (owner, admin)
--   get_user_owner_org_ids()     suppression de l'organisation
--   Les helpers sont SECURITY DEFINER pour ne pas réentrer dans la RLS
--   de org_members. Le viewer n'a aucune policy d'écriture.
--
-- Étanchéité même si RLS est contournée (service_role)
--   UNIQUE (id, organization_id) + FK composite (parent_id, organization_id).
--   organization_id est immuable. Le grain des faits est immuable.
--
-- Faits
--   Compteurs bruts additifs uniquement. Les taux sont dans
--   kpi_definitions.formula_json et ne sont jamais stockés.
--   UPSERT : UNIQUE (organization_id, date, agent_id, skill_id)
--            UNIQUE (organization_id, date, skill_id)
--   L'index unique commence par (organization_id, date) : cet accès est
--   déjà couvert. (organization_id, agent_id, date) est un index séparé.
--
-- Historique d'équipe
--   end_date est incluse (dernier jour). NULL = affectation en cours,
--   équivalente à +infinity dans la contrainte d'exclusion.
--   L'affectation suivante démarre le lendemain. Pour changer d'équipe
--   dans une transaction : SET CONSTRAINTS agent_assignments_no_overlap
--   DEFERRED, puis clôturer l'ancienne ligne et insérer la nouvelle.
--
-- Contrat d'import des temps d'état (logged / available / aux)
--   Ces durées ne sont pas naturellement au grain skill. Les déposer sur
--   une seule ligne Date x Agent (les autres skills du jour restent à 0)
--   ou les répartir sans recouvrement. Les métriques de contact
--   (handled, talk, hold, acw, transfers, fcr, csat, qa) sont, elles,
--   partitionnées par skill : un contact = une ligne.
--
-- custom_metrics additifs attendus par le catalogue
--   file fact_queue_daily : frt_sum_sec, frt_count,
--     concurrency_weighted_sum, concurrency_samples,
--     resolution_time_sum_sec, resolution_count
--   file fact_agent_daily : adherence_in_adherence_sec,
--     adherence_scheduled_sec
--   Une moyenne = somme / somme, jamais une moyenne de moyennes.
--
-- Supprimer une organisation efface ses données métier (trigger BEFORE
-- DELETE) et conserve le catalogue KPI système.
-- =============================================================================

SET search_path = public, extensions;

DO $preflight$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'auth.uid() est requis : cette migration cible Supabase';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'le rôle authenticated est requis : cette migration cible Supabase';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    RAISE EXCEPTION 'le rôle anon est requis : cette migration cible Supabase';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'le rôle service_role est requis : cette migration cible Supabase';
  END IF;
END
$preflight$;

CREATE SCHEMA IF NOT EXISTS extensions;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------

CREATE TYPE public.org_role AS ENUM (
  'owner',
  'admin',
  'manager',
  'viewer'
);

CREATE TYPE public.activity_channel AS ENUM (
  'voice',
  'chat',
  'email',
  'backoffice'
);

CREATE TYPE public.agent_status AS ENUM (
  'active',
  'inactive',
  'onboarding'
);

CREATE TYPE public.kpi_channel AS ENUM (
  'voice',
  'chat',
  'email',
  'backoffice',
  'quality',
  'wfm',
  'all'
);

CREATE TYPE public.kpi_unit AS ENUM (
  'percent',
  'seconds',
  'number',
  'currency',
  'score'
);

CREATE TYPE public.kpi_direction AS ENUM (
  'higher_is_better',
  'lower_is_better'
);

CREATE TYPE public.import_source AS ENUM (
  'csv',
  'manual',
  'api'
);

COMMENT ON TYPE public.activity_channel IS
  'Canal opérationnel d''une activité. Le catalogue KPI utilise kpi_channel, qui ajoute quality, wfm et all.';

COMMENT ON TYPE public.kpi_channel IS
  'Famille d''affichage du catalogue. Le filtre de skills réellement agrégés est formula_json.skill_channel_filter.';

-- -----------------------------------------------------------------------------
-- Utilitaires de contrainte
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_plausible_email(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT p_value IS NULL
    OR (
      char_length(p_value) BETWEEN 3 AND 254
      AND p_value = btrim(p_value)
      AND p_value ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    );
$$;

COMMENT ON FUNCTION public.is_plausible_email(text) IS
  'Contrôle d''e-mail volontairement simple, partagé par les CHECK.';

-- -----------------------------------------------------------------------------
-- Référentiel tenant
-- -----------------------------------------------------------------------------

CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizations_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT organizations_slug_chk CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND char_length(slug) BETWEEN 2 AND 63
  ),
  CONSTRAINT organizations_slug_key UNIQUE (slug)
);

COMMENT ON TABLE public.organizations IS
  'Entreprise cliente. Le slug est l''identifiant d''URL, en minuscules.';

CREATE TABLE public.org_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role public.org_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_members_org_user_key UNIQUE (organization_id, user_id),
  CONSTRAINT org_members_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT org_members_user_id_fkey
    FOREIGN KEY (user_id)
    REFERENCES auth.users (id)
    ON DELETE CASCADE
);

COMMENT ON TABLE public.org_members IS
  'Appartenance et rôle. Un utilisateur, un rôle par organisation. Le dernier owner ne peut pas être retiré.';

CREATE INDEX org_members_user_role_org_idx
  ON public.org_members (user_id, role, organization_id);

CREATE TABLE public.activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  channel_type public.activity_channel NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  CONSTRAINT activities_code_chk CHECK (
    code = btrim(code)
    AND char_length(code) BETWEEN 1 AND 64
  ),
  CONSTRAINT activities_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT activities_org_code_key UNIQUE (organization_id, code),
  CONSTRAINT activities_id_org_key UNIQUE (id, organization_id),
  CONSTRAINT activities_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.activities IS
  'Famille de production (ex. Service client voix). Le code est unique dans l''organisation.';

CREATE TABLE public.skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  CONSTRAINT skills_code_chk CHECK (
    code = btrim(code)
    AND char_length(code) BETWEEN 1 AND 64
  ),
  CONSTRAINT skills_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT skills_org_code_key UNIQUE (organization_id, code),
  CONSTRAINT skills_id_org_key UNIQUE (id, organization_id),
  CONSTRAINT skills_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT skills_activity_same_org_fkey
    FOREIGN KEY (activity_id, organization_id)
    REFERENCES public.activities (id, organization_id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.skills IS
  'Compétence rattachée à une activité de la même organisation. Désactiver plutôt que supprimer si des faits existent.';

CREATE INDEX skills_org_activity_idx
  ON public.skills (organization_id, activity_id);

CREATE TABLE public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  name text NOT NULL,
  manager_name text,
  manager_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teams_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT teams_manager_name_chk CHECK (
    manager_name IS NULL
    OR (
      manager_name = btrim(manager_name)
      AND char_length(manager_name) BETWEEN 1 AND 160
    )
  ),
  CONSTRAINT teams_manager_email_chk CHECK (
    public.is_plausible_email(manager_email)
  ),
  CONSTRAINT teams_id_org_key UNIQUE (id, organization_id),
  CONSTRAINT teams_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.teams IS
  'Équipe. Le manager est dénormalisé : l''historique d''encadrement d''un agent passe par agent_assignments.';

CREATE INDEX teams_org_name_idx
  ON public.teams (organization_id, name);

CREATE TABLE public.agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  employee_code text NOT NULL,
  full_name text NOT NULL,
  email text,
  weekly_contract_hours numeric(4, 2) NOT NULL DEFAULT 35,
  status public.agent_status NOT NULL,
  needs_completion boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agents_employee_code_chk CHECK (
    employee_code = btrim(employee_code)
    AND char_length(employee_code) BETWEEN 1 AND 64
  ),
  CONSTRAINT agents_full_name_chk CHECK (
    full_name = btrim(full_name)
    AND char_length(full_name) BETWEEN 1 AND 200
  ),
  CONSTRAINT agents_email_chk CHECK (
    public.is_plausible_email(email)
  ),
  CONSTRAINT agents_contract_hours_chk CHECK (
    weekly_contract_hours > 0
    AND weekly_contract_hours <= 80
  ),
  CONSTRAINT agents_org_employee_code_key UNIQUE (organization_id, employee_code),
  CONSTRAINT agents_id_org_key UNIQUE (id, organization_id),
  CONSTRAINT agents_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.agents IS
  'Collaborateur. employee_code est la clé d''import. Un agent qui a des faits, des absences ou des affectations ne se supprime pas : passer status à inactive.';

COMMENT ON COLUMN public.agents.needs_completion IS
  'true quand l''agent a été créé automatiquement pendant un import historique et que sa fiche doit être complétée.';

COMMENT ON COLUMN public.agents.weekly_contract_hours IS
  'Contrat hebdomadaire courant, en heures. Plafond technique 80. Pas d''historique de contrat dans ce schéma.';

COMMENT ON COLUMN public.agents.email IS
  'Nullable : un agent auto-créé peut ne pas avoir d''e-mail. Non unique, pour ne pas bloquer l''import.';

CREATE INDEX agents_org_status_idx
  ON public.agents (organization_id, status);

CREATE INDEX agents_needs_completion_idx
  ON public.agents (organization_id)
  WHERE needs_completion;

CREATE TABLE public.agent_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  team_id uuid NOT NULL,
  start_date date NOT NULL,
  end_date date,
  CONSTRAINT agent_assignments_dates_chk CHECK (
    end_date IS NULL OR end_date >= start_date
  ),
  CONSTRAINT agent_assignments_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT agent_assignments_agent_same_org_fkey
    FOREIGN KEY (agent_id, organization_id)
    REFERENCES public.agents (id, organization_id)
    ON DELETE RESTRICT,
  CONSTRAINT agent_assignments_team_same_org_fkey
    FOREIGN KEY (team_id, organization_id)
    REFERENCES public.teams (id, organization_id)
    ON DELETE RESTRICT,
  CONSTRAINT agent_assignments_no_overlap
    EXCLUDE USING gist (
      agent_id WITH =,
      daterange(start_date, COALESCE(end_date, 'infinity'::date), '[]') WITH &&
    )
    DEFERRABLE INITIALLY IMMEDIATE
);

COMMENT ON TABLE public.agent_assignments IS
  'Historique d''équipe. end_date incluse, NULL = en cours. Deux périodes du même agent ne peuvent pas se chevaucher, y compris deux affectations ouvertes.';

COMMENT ON COLUMN public.agent_assignments.end_date IS
  'Dernier jour inclus dans l''équipe. NULL jusqu''à +infinity. L''affectation suivante commence le lendemain.';

CREATE INDEX agent_assignments_org_agent_start_idx
  ON public.agent_assignments (organization_id, agent_id, start_date);

CREATE INDEX agent_assignments_org_team_start_idx
  ON public.agent_assignments (organization_id, team_id, start_date);

CREATE INDEX agent_assignments_current_idx
  ON public.agent_assignments (organization_id, agent_id)
  WHERE end_date IS NULL;

CREATE TABLE public.agent_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  skill_id uuid NOT NULL,
  acquired_date date NOT NULL,
  proficiency_level integer NOT NULL DEFAULT 1,
  CONSTRAINT agent_skills_proficiency_chk CHECK (proficiency_level >= 1),
  CONSTRAINT agent_skills_agent_skill_key UNIQUE (agent_id, skill_id),
  CONSTRAINT agent_skills_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT agent_skills_agent_same_org_fkey
    FOREIGN KEY (agent_id, organization_id)
    REFERENCES public.agents (id, organization_id)
    ON DELETE CASCADE,
  CONSTRAINT agent_skills_skill_same_org_fkey
    FOREIGN KEY (skill_id, organization_id)
    REFERENCES public.skills (id, organization_id)
    ON DELETE CASCADE
);

COMMENT ON TABLE public.agent_skills IS
  'Compétence détenue aujourd''hui. UNIQUE (agent_id, skill_id) : une ligne courante, proficiency_level est mis à jour. acquired_date est la date d''acquisition initiale.';

CREATE INDEX agent_skills_org_agent_idx
  ON public.agent_skills (organization_id, agent_id);

CREATE INDEX agent_skills_org_skill_idx
  ON public.agent_skills (organization_id, skill_id);

CREATE TABLE public.agent_absences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  "date" date NOT NULL,
  absence_type text NOT NULL,
  hours numeric(4, 2) NOT NULL,
  CONSTRAINT agent_absences_type_chk CHECK (
    absence_type = btrim(absence_type)
    AND char_length(absence_type) BETWEEN 1 AND 64
  ),
  CONSTRAINT agent_absences_hours_chk CHECK (
    hours > 0
    AND hours <= 24
  ),
  CONSTRAINT agent_absences_natural_key
    UNIQUE (organization_id, agent_id, "date", absence_type),
  CONSTRAINT agent_absences_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT agent_absences_agent_same_org_fkey
    FOREIGN KEY (agent_id, organization_id)
    REFERENCES public.agents (id, organization_id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.agent_absences IS
  'Absences pour la capacité WFM. Clé naturelle (organisation, agent, jour, type) : l''import doit canoniser absence_type. La somme des heures d''un agent sur un jour ne peut pas dépasser 24.';

CREATE INDEX agent_absences_org_date_idx
  ON public.agent_absences (organization_id, "date");

-- -----------------------------------------------------------------------------
-- Faits journaliers — compteurs additifs, grain strict
-- -----------------------------------------------------------------------------

CREATE TABLE public.fact_agent_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  "date" date NOT NULL,
  agent_id uuid NOT NULL,
  skill_id uuid NOT NULL,
  handled_count integer NOT NULL DEFAULT 0,
  talk_time_sec integer NOT NULL DEFAULT 0,
  hold_time_sec integer NOT NULL DEFAULT 0,
  acw_time_sec integer NOT NULL DEFAULT 0,
  logged_time_sec integer NOT NULL DEFAULT 0,
  available_time_sec integer NOT NULL DEFAULT 0,
  aux_time_sec integer NOT NULL DEFAULT 0,
  transfers_count integer NOT NULL DEFAULT 0,
  fcr_count integer NOT NULL DEFAULT 0,
  csat_score_sum numeric(14, 4) NOT NULL DEFAULT 0,
  csat_responses_count integer NOT NULL DEFAULT 0,
  qa_score_sum numeric(14, 4) NOT NULL DEFAULT 0,
  qa_eval_count integer NOT NULL DEFAULT 0,
  custom_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fact_agent_daily_nonneg_chk CHECK (
    handled_count >= 0
    AND talk_time_sec >= 0
    AND hold_time_sec >= 0
    AND acw_time_sec >= 0
    AND logged_time_sec >= 0
    AND available_time_sec >= 0
    AND aux_time_sec >= 0
    AND transfers_count >= 0
    AND fcr_count >= 0
    AND csat_score_sum >= 0
    AND csat_responses_count >= 0
    AND qa_score_sum >= 0
    AND qa_eval_count >= 0
  ),
  CONSTRAINT fact_agent_daily_custom_metrics_chk CHECK (
    jsonb_typeof(custom_metrics) = 'object'
  ),
  CONSTRAINT fact_agent_daily_grain_key
    UNIQUE (organization_id, "date", agent_id, skill_id),
  CONSTRAINT fact_agent_daily_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT fact_agent_daily_agent_same_org_fkey
    FOREIGN KEY (agent_id, organization_id)
    REFERENCES public.agents (id, organization_id)
    ON DELETE RESTRICT,
  CONSTRAINT fact_agent_daily_skill_same_org_fkey
    FOREIGN KEY (skill_id, organization_id)
    REFERENCES public.skills (id, organization_id)
    ON DELETE RESTRICT
) WITH (
  fillfactor = 90,
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.02
);

COMMENT ON TABLE public.fact_agent_daily IS
  'Grain Date x Agent x Skill. Toutes les colonnes numériques sont des compteurs additifs, en unités entières ou en secondes (jamais en millisecondes). Ne pas y stocker de taux. UPSERT sur fact_agent_daily_grain_key.';

COMMENT ON CONSTRAINT fact_agent_daily_grain_key ON public.fact_agent_daily IS
  'Cible d''UPSERT. Le préfixe (organization_id, date) couvre les filtres de période ; pas de second index identique, pour ne pas taxer chaque UPSERT.';

COMMENT ON COLUMN public.fact_agent_daily.logged_time_sec IS
  'Temps d''état. Ne pas le dupliquer sur plusieurs skills du même agent le même jour.';

COMMENT ON COLUMN public.fact_agent_daily.available_time_sec IS
  'Temps d''état disponible. Même contrat anti-doublon que logged_time_sec.';

COMMENT ON COLUMN public.fact_agent_daily.aux_time_sec IS
  'Temps d''état auxiliaire. Même contrat anti-doublon que logged_time_sec.';

COMMENT ON COLUMN public.fact_agent_daily.custom_metrics IS
  'Objet JSON de compteurs additifs. Clé catalogue : adherence_in_adherence_sec, adherence_scheduled_sec.';

CREATE INDEX fact_agent_daily_org_agent_date_idx
  ON public.fact_agent_daily (organization_id, agent_id, "date");

CREATE INDEX fact_agent_daily_org_skill_date_idx
  ON public.fact_agent_daily (organization_id, skill_id, "date");

CREATE TABLE public.fact_queue_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  "date" date NOT NULL,
  skill_id uuid NOT NULL,
  offered_count integer NOT NULL DEFAULT 0,
  handled_count integer NOT NULL DEFAULT 0,
  abandoned_count integer NOT NULL DEFAULT 0,
  sla_answered_count integer NOT NULL DEFAULT 0,
  sla_threshold_sec integer NOT NULL DEFAULT 20,
  wait_time_total_sec integer NOT NULL DEFAULT 0,
  backlog_count integer NOT NULL DEFAULT 0,
  reopened_count integer NOT NULL DEFAULT 0,
  custom_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fact_queue_daily_nonneg_chk CHECK (
    offered_count >= 0
    AND handled_count >= 0
    AND abandoned_count >= 0
    AND sla_answered_count >= 0
    AND sla_threshold_sec >= 0
    AND wait_time_total_sec >= 0
    AND backlog_count >= 0
    AND reopened_count >= 0
  ),
  CONSTRAINT fact_queue_daily_custom_metrics_chk CHECK (
    jsonb_typeof(custom_metrics) = 'object'
  ),
  CONSTRAINT fact_queue_daily_grain_key
    UNIQUE (organization_id, "date", skill_id),
  CONSTRAINT fact_queue_daily_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT fact_queue_daily_skill_same_org_fkey
    FOREIGN KEY (skill_id, organization_id)
    REFERENCES public.skills (id, organization_id)
    ON DELETE RESTRICT
) WITH (
  fillfactor = 90,
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.02
);

COMMENT ON TABLE public.fact_queue_daily IS
  'Grain Date x Skill. Métriques de file non reconstruites par somme d''agents (offert, abandon, SLA, attente, backlog, réouverture). Compteurs additifs, sauf sla_threshold_sec (attribut) et backlog_count (stock).';

COMMENT ON CONSTRAINT fact_queue_daily_grain_key ON public.fact_queue_daily IS
  'Cible d''UPSERT. Le préfixe (organization_id, date) couvre les filtres de période.';

COMMENT ON COLUMN public.fact_queue_daily.sla_threshold_sec IS
  'Seuil, en secondes, utilisé à l''import pour produire sla_answered_count. Attribut non additif : ne pas le sommer. Un seul seuil par jour et par skill.';

COMMENT ON COLUMN public.fact_queue_daily.sla_answered_count IS
  'Contacts répondus dans sla_threshold_sec. Le KPI QS ne recalcule pas le seuil.';

COMMENT ON COLUMN public.fact_queue_daily.wait_time_total_sec IS
  'Somme des attentes des contacts répondus uniquement, en secondes. L''ASA divise par handled_count, pas par offered_count.';

COMMENT ON COLUMN public.fact_queue_daily.backlog_count IS
  'Stock de fin de journée. Non additif : ne pas sommer sur une période.';

COMMENT ON COLUMN public.fact_queue_daily.custom_metrics IS
  'Objet JSON de compteurs additifs. Clés catalogue : frt_sum_sec, frt_count, concurrency_weighted_sum, concurrency_samples, resolution_time_sum_sec, resolution_count.';

CREATE INDEX fact_queue_daily_org_skill_date_idx
  ON public.fact_queue_daily (organization_id, skill_id, "date");

-- -----------------------------------------------------------------------------
-- Catalogue KPI et imports
-- -----------------------------------------------------------------------------

CREATE TABLE public.kpi_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  code text NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  channel_type public.kpi_channel NOT NULL,
  unit public.kpi_unit NOT NULL,
  direction public.kpi_direction NOT NULL,
  formula_json jsonb,
  is_system boolean NOT NULL DEFAULT true,
  CONSTRAINT kpi_definitions_code_chk CHECK (
    code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  CONSTRAINT kpi_definitions_name_chk CHECK (
    name = btrim(name)
    AND char_length(name) BETWEEN 1 AND 160
  ),
  CONSTRAINT kpi_definitions_description_chk CHECK (
    char_length(btrim(description)) > 0
  ),
  CONSTRAINT kpi_definitions_scope_chk CHECK (
    (is_system = true AND organization_id IS NULL)
    OR (is_system = false AND organization_id IS NOT NULL)
  ),
  CONSTRAINT kpi_definitions_system_formula_chk CHECK (
    is_system = false OR formula_json IS NOT NULL
  ),
  CONSTRAINT kpi_definitions_formula_object_chk CHECK (
    formula_json IS NULL OR jsonb_typeof(formula_json) = 'object'
  ),
  CONSTRAINT kpi_definitions_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT
);

COMMENT ON TABLE public.kpi_definitions IS
  'Dictionnaire de KPI. is_system + organization_id NULL = catalogue partagé, non modifiable par les tenants. Un KPI custom appartient à une seule organisation. formula_json est un DSL fermé, jamais du SQL.';

COMMENT ON COLUMN public.kpi_definitions.channel_type IS
  'Famille du catalogue (voix, chat, e-mail, qualité, WFM, all). Ne pas le confondre avec le filtre de skills porté par formula_json.';

COMMENT ON COLUMN public.kpi_definitions.formula_json IS
  'DSL v1 : aggregation ratio | sum | stock. Termes op = sum | avg | last_by_date | add | mul. Sources : fact_agent_daily, fact_queue_daily, agent_absences, agent_contract_days. skill_channel_filter absent = tous les skills.';

CREATE UNIQUE INDEX kpi_definitions_system_code_uidx
  ON public.kpi_definitions (code)
  WHERE organization_id IS NULL;

CREATE UNIQUE INDEX kpi_definitions_org_code_uidx
  ON public.kpi_definitions (organization_id, code)
  WHERE organization_id IS NOT NULL;

CREATE TABLE public.org_kpi_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  kpi_id uuid NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  target_value numeric(14, 4),
  CONSTRAINT org_kpi_settings_org_kpi_key UNIQUE (organization_id, kpi_id),
  CONSTRAINT org_kpi_settings_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT org_kpi_settings_kpi_id_fkey
    FOREIGN KEY (kpi_id)
    REFERENCES public.kpi_definitions (id)
    ON DELETE CASCADE
);

COMMENT ON TABLE public.org_kpi_settings IS
  'Activation et cible d''un KPI pour une organisation. La cible est dans l''unité du KPI (pourcent 0-100, secondes, score, volume). Un KPI custom d''une autre organisation est refusé par trigger.';

COMMENT ON COLUMN public.org_kpi_settings.target_value IS
  'NULL = pas de cible. L''unité est celle de kpi_definitions.unit.';

CREATE INDEX org_kpi_settings_kpi_idx
  ON public.org_kpi_settings (kpi_id);

CREATE TABLE public.import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  source_type public.import_source NOT NULL,
  file_name text,
  rows_processed integer NOT NULL DEFAULT 0,
  agents_auto_created integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  CONSTRAINT import_batches_file_chk CHECK (
    (
      file_name IS NULL
      OR (
        file_name = btrim(file_name)
        AND char_length(file_name) BETWEEN 1 AND 512
      )
    )
    AND (source_type <> 'csv' OR file_name IS NOT NULL)
  ),
  CONSTRAINT import_batches_counts_chk CHECK (
    rows_processed >= 0
    AND agents_auto_created >= 0
  ),
  CONSTRAINT import_batches_organization_id_fkey
    FOREIGN KEY (organization_id)
    REFERENCES public.organizations (id)
    ON DELETE RESTRICT,
  CONSTRAINT import_batches_created_by_fkey
    FOREIGN KEY (created_by)
    REFERENCES auth.users (id)
    ON DELETE SET NULL
);

COMMENT ON TABLE public.import_batches IS
  'Journal d''import append-only. Une correction est un nouveau batch. La suppression n''est possible que pendant la suppression de l''organisation.';

COMMENT ON COLUMN public.import_batches.agents_auto_created IS
  'Agents insérés à la volée avec needs_completion = true pendant ce batch.';

COMMENT ON COLUMN public.import_batches.created_by IS
  'Forcé à auth.uid() quand un JWT est présent. Le service_role peut le renseigner explicitement.';

CREATE INDEX import_batches_org_created_idx
  ON public.import_batches (organization_id, created_at DESC);

CREATE INDEX import_batches_created_by_idx
  ON public.import_batches (created_by);

-- -----------------------------------------------------------------------------
-- Fonctions d'isolation
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_user_org_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT om.organization_id
  FROM public.org_members AS om
  WHERE om.user_id = auth.uid();
$$;

COMMENT ON FUNCTION public.get_user_org_ids() IS
  'Organisations du JWT courant, tous rôles. SECURITY DEFINER pour éviter la récursion RLS sur org_members.';

CREATE OR REPLACE FUNCTION public.get_user_writable_org_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT om.organization_id
  FROM public.org_members AS om
  WHERE om.user_id = auth.uid()
    AND om.role IN ('owner', 'admin', 'manager');
$$;

COMMENT ON FUNCTION public.get_user_writable_org_ids() IS
  'Organisations où le JWT peut écrire les données opérationnelles (owner, admin, manager).';

CREATE OR REPLACE FUNCTION public.get_user_admin_org_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT om.organization_id
  FROM public.org_members AS om
  WHERE om.user_id = auth.uid()
    AND om.role IN ('owner', 'admin');
$$;

COMMENT ON FUNCTION public.get_user_admin_org_ids() IS
  'Organisations où le JWT administre les membres, les KPI custom et les cibles.';

CREATE OR REPLACE FUNCTION public.get_user_owner_org_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT om.organization_id
  FROM public.org_members AS om
  WHERE om.user_id = auth.uid()
    AND om.role = 'owner';
$$;

COMMENT ON FUNCTION public.get_user_owner_org_ids() IS
  'Organisations dont le JWT est owner. Seul ce rôle peut supprimer l''organisation.';

-- -----------------------------------------------------------------------------
-- Triggers d'intégrité
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_id_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP IS DISTINCT FROM 'UPDATE' THEN
    RAISE EXCEPTION 'enforce_id_immutability est une fonction trigger';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'id est immuable sur %', TG_TABLE_NAME;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_tenant_key_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP IS DISTINCT FROM 'UPDATE' THEN
    RAISE EXCEPTION 'enforce_tenant_key_immutability est une fonction trigger';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'id est immuable sur %', TG_TABLE_NAME;
  END IF;

  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'organization_id est immuable sur %', TG_TABLE_NAME;
  END IF;

  IF TG_TABLE_NAME = 'fact_agent_daily' THEN
    IF NEW."date" IS DISTINCT FROM OLD."date"
       OR NEW.agent_id IS DISTINCT FROM OLD.agent_id
       OR NEW.skill_id IS DISTINCT FROM OLD.skill_id THEN
      RAISE EXCEPTION 'date, agent_id et skill_id sont immuables sur fact_agent_daily';
    END IF;
  ELSIF TG_TABLE_NAME = 'fact_queue_daily' THEN
    IF NEW."date" IS DISTINCT FROM OLD."date"
       OR NEW.skill_id IS DISTINCT FROM OLD.skill_id THEN
      RAISE EXCEPTION 'date et skill_id sont immuables sur fact_queue_daily';
    END IF;
  ELSIF TG_TABLE_NAME = 'agent_assignments' THEN
    IF NEW.agent_id IS DISTINCT FROM OLD.agent_id
       OR NEW.team_id IS DISTINCT FROM OLD.team_id THEN
      RAISE EXCEPTION 'agent_id et team_id sont immuables sur agent_assignments';
    END IF;
  ELSIF TG_TABLE_NAME = 'agent_skills' THEN
    IF NEW.agent_id IS DISTINCT FROM OLD.agent_id
       OR NEW.skill_id IS DISTINCT FROM OLD.skill_id THEN
      RAISE EXCEPTION 'agent_id et skill_id sont immuables sur agent_skills';
    END IF;
  ELSIF TG_TABLE_NAME = 'agent_absences' THEN
    IF NEW.agent_id IS DISTINCT FROM OLD.agent_id THEN
      RAISE EXCEPTION 'agent_id est immuable sur agent_absences';
    END IF;
  ELSIF TG_TABLE_NAME = 'kpi_definitions' THEN
    IF NEW.code IS DISTINCT FROM OLD.code
       OR NEW.is_system IS DISTINCT FROM OLD.is_system THEN
      RAISE EXCEPTION 'code et is_system sont immuables sur kpi_definitions';
    END IF;
  ELSIF TG_TABLE_NAME = 'org_kpi_settings' THEN
    IF NEW.kpi_id IS DISTINCT FROM OLD.kpi_id THEN
      RAISE EXCEPTION 'kpi_id est immuable sur org_kpi_settings';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_import_batch_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('ez.purging_organization', true) = 'on' THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'import_batches est un journal append-only';
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_org_member_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_actor_role public.org_role;
  v_other_owners integer;
BEGIN
  IF current_setting('ez.purging_organization', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_actor IS NOT NULL THEN
      SELECT om.role
        INTO v_actor_role
      FROM public.org_members AS om
      WHERE om.organization_id = NEW.organization_id
        AND om.user_id = v_actor;

      IF v_actor_role IS NULL THEN
        IF NEW.role <> 'owner' OR NEW.user_id IS DISTINCT FROM v_actor THEN
          RAISE EXCEPTION 'Le premier membre d''une organisation est son créateur, avec le rôle owner';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM public.org_members AS om
          WHERE om.organization_id = NEW.organization_id
        ) THEN
          RAISE EXCEPTION 'Seuls un owner ou un admin peuvent ajouter un membre';
        END IF;
      ELSIF v_actor_role NOT IN ('owner', 'admin') THEN
        RAISE EXCEPTION 'Seuls un owner ou un admin peuvent ajouter un membre';
      ELSIF NEW.role = 'owner' AND v_actor_role <> 'owner' THEN
        RAISE EXCEPTION 'Seul un owner peut accorder le rôle owner';
      END IF;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'id, organization_id et user_id sont immuables sur org_members';
    END IF;

    IF OLD.role = 'owner' AND NEW.role IS DISTINCT FROM 'owner' THEN
      SELECT count(*)
        INTO v_other_owners
      FROM public.org_members AS om
      WHERE om.organization_id = OLD.organization_id
        AND om.role = 'owner'
        AND om.id <> OLD.id;

      IF v_other_owners = 0 THEN
        RAISE EXCEPTION 'Impossible de rétrograder le dernier owner';
      END IF;
    END IF;

    IF v_actor IS NOT NULL THEN
      SELECT om.role
        INTO v_actor_role
      FROM public.org_members AS om
      WHERE om.organization_id = OLD.organization_id
        AND om.user_id = v_actor;

      IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'admin') THEN
        RAISE EXCEPTION 'Seuls un owner ou un admin peuvent modifier un membre';
      ELSIF OLD.role = 'owner' AND v_actor_role <> 'owner' THEN
        RAISE EXCEPTION 'Seul un owner peut modifier un owner';
      ELSIF NEW.role = 'owner'
        AND OLD.role IS DISTINCT FROM 'owner'
        AND v_actor_role <> 'owner' THEN
        RAISE EXCEPTION 'Seul un owner peut accorder le rôle owner';
      END IF;
    END IF;

    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.role = 'owner' THEN
      SELECT count(*)
        INTO v_other_owners
      FROM public.org_members AS om
      WHERE om.organization_id = OLD.organization_id
        AND om.role = 'owner'
        AND om.id <> OLD.id;

      IF v_other_owners = 0 THEN
        RAISE EXCEPTION 'Impossible de retirer le dernier owner';
      END IF;

      IF v_actor IS NOT NULL THEN
        SELECT om.role
          INTO v_actor_role
        FROM public.org_members AS om
        WHERE om.organization_id = OLD.organization_id
          AND om.user_id = v_actor;

        IF v_actor_role IS DISTINCT FROM 'owner' THEN
          RAISE EXCEPTION 'Seul un owner peut retirer un owner';
        END IF;
      END IF;
    ELSIF v_actor IS NOT NULL THEN
      SELECT om.role
        INTO v_actor_role
      FROM public.org_members AS om
      WHERE om.organization_id = OLD.organization_id
        AND om.user_id = v_actor;

      IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'admin') THEN
        RAISE EXCEPTION 'Seuls un owner ou un admin peuvent retirer un membre';
      END IF;
    END IF;

    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'guard_org_member_write est une fonction trigger';
END;
$$;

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

COMMENT ON FUNCTION public.purge_organization_children() IS
  'Efface les données métier dans un ordre compatible avec les FK RESTRICT. Le catalogue KPI système (organization_id NULL) est conservé.';

CREATE OR REPLACE FUNCTION public.handle_new_organization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF TG_OP IS DISTINCT FROM 'INSERT' THEN
    RAISE EXCEPTION 'handle_new_organization est une fonction trigger';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    INSERT INTO public.org_members (organization_id, user_id, role)
    VALUES (NEW.id, auth.uid(), 'owner');
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_new_organization() IS
  'Le créateur authentifié devient owner. Sans JWT (service_role), le membre owner est inséré explicitement.';

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP NOT IN ('INSERT', 'UPDATE') THEN
    RAISE EXCEPTION 'set_updated_at est une fonction trigger';
  END IF;

  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_import_batch_actor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP IS DISTINCT FROM 'INSERT' THEN
    RAISE EXCEPTION 'set_import_batch_actor est une fonction trigger';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    NEW.created_by = auth.uid();
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_org_kpi_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_kpi_org uuid;
  v_is_system boolean;
BEGIN
  IF TG_OP NOT IN ('INSERT', 'UPDATE') THEN
    RAISE EXCEPTION 'assert_org_kpi_access est une fonction trigger';
  END IF;

  SELECT k.organization_id, k.is_system
    INTO v_kpi_org, v_is_system
  FROM public.kpi_definitions AS k
  WHERE k.id = NEW.kpi_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kpi_id % introuvable', NEW.kpi_id;
  END IF;

  IF v_is_system THEN
    RETURN NEW;
  END IF;

  IF v_kpi_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'Le KPI custom % n''appartient pas à l''organisation %', NEW.kpi_id, NEW.organization_id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_kpi_code_available()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF TG_OP NOT IN ('INSERT', 'UPDATE') THEN
    RAISE EXCEPTION 'assert_kpi_code_available est une fonction trigger';
  END IF;

  IF NEW.organization_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.kpi_definitions AS k
    WHERE k.code = NEW.code
      AND k.organization_id IS NULL
      AND k.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Le code % est réservé par un KPI système', NEW.code;
  END IF;

  IF NEW.organization_id IS NULL AND EXISTS (
    SELECT 1
    FROM public.kpi_definitions AS k
    WHERE k.code = NEW.code
      AND k.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'Le code système % est déjà utilisé', NEW.code;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_absence_hours_within_day()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_total numeric;
BEGIN
  IF TG_OP NOT IN ('INSERT', 'UPDATE') THEN
    RAISE EXCEPTION 'assert_absence_hours_within_day est une fonction trigger';
  END IF;

  PERFORM 1
  FROM public.agents AS a
  WHERE a.id = NEW.agent_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agent % introuvable', NEW.agent_id;
  END IF;

  SELECT COALESCE(SUM(ab.hours), 0)
    INTO v_total
  FROM public.agent_absences AS ab
  WHERE ab.agent_id = NEW.agent_id
    AND ab."date" = NEW."date"
    AND ab.id IS DISTINCT FROM NEW.id;

  IF v_total + NEW.hours > 24 THEN
    RAISE EXCEPTION 'Les heures d''absence de cet agent dépassent 24 h le %', NEW."date";
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- Branchement des triggers
-- -----------------------------------------------------------------------------

CREATE TRIGGER trg_organizations_00_immutable
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_id_immutability();

CREATE TRIGGER trg_organizations_00_purge
  BEFORE DELETE ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION public.purge_organization_children();

CREATE TRIGGER trg_organizations_10_owner
  AFTER INSERT ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_organization();

DO $triggers$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'org_members',
    'activities',
    'skills',
    'teams',
    'agents',
    'agent_assignments',
    'agent_skills',
    'agent_absences',
    'fact_agent_daily',
    'fact_queue_daily',
    'kpi_definitions',
    'org_kpi_settings'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_key_immutability()',
      'trg_' || t || '_00_immutable',
      t
    );
  END LOOP;
END
$triggers$;

CREATE TRIGGER trg_org_members_10_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.org_members
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_org_member_write();

CREATE TRIGGER trg_agent_absences_10_hours
  BEFORE INSERT OR UPDATE ON public.agent_absences
  FOR EACH ROW
  EXECUTE FUNCTION public.assert_absence_hours_within_day();

CREATE TRIGGER trg_fact_agent_daily_20_touch
  BEFORE INSERT OR UPDATE ON public.fact_agent_daily
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_fact_queue_daily_20_touch
  BEFORE INSERT OR UPDATE ON public.fact_queue_daily
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_kpi_definitions_10_code
  BEFORE INSERT OR UPDATE ON public.kpi_definitions
  FOR EACH ROW
  EXECUTE FUNCTION public.assert_kpi_code_available();

CREATE TRIGGER trg_org_kpi_settings_10_scope
  BEFORE INSERT OR UPDATE ON public.org_kpi_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.assert_org_kpi_access();

CREATE TRIGGER trg_import_batches_10_actor
  BEFORE INSERT ON public.import_batches
  FOR EACH ROW
  EXECUTE FUNCTION public.set_import_batch_actor();

CREATE TRIGGER trg_import_batches_10_append_only
  BEFORE UPDATE OR DELETE ON public.import_batches
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_import_batch_append_only();

-- -----------------------------------------------------------------------------
-- Privilèges
-- Le service_role conserve ALL (imports serveur, BYPASSRLS).
-- anon n'a aucun droit. authenticated est ensuite restreint par la RLS.
-- import_batches : SELECT + INSERT seulement (journal append-only).
-- -----------------------------------------------------------------------------

REVOKE ALL ON TABLE
  public.organizations,
  public.org_members,
  public.activities,
  public.skills,
  public.teams,
  public.agents,
  public.agent_assignments,
  public.agent_skills,
  public.agent_absences,
  public.fact_agent_daily,
  public.fact_queue_daily,
  public.kpi_definitions,
  public.org_kpi_settings,
  public.import_batches
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.organizations,
  public.org_members,
  public.activities,
  public.skills,
  public.teams,
  public.agents,
  public.agent_assignments,
  public.agent_skills,
  public.agent_absences,
  public.fact_agent_daily,
  public.fact_queue_daily,
  public.kpi_definitions,
  public.org_kpi_settings
TO authenticated;

GRANT SELECT, INSERT ON TABLE public.import_batches TO authenticated;

GRANT ALL ON TABLE
  public.organizations,
  public.org_members,
  public.activities,
  public.skills,
  public.teams,
  public.agents,
  public.agent_assignments,
  public.agent_skills,
  public.agent_absences,
  public.fact_agent_daily,
  public.fact_queue_daily,
  public.kpi_definitions,
  public.org_kpi_settings,
  public.import_batches
TO service_role;

REVOKE ALL ON FUNCTION
  public.is_plausible_email(text),
  public.get_user_org_ids(),
  public.get_user_writable_org_ids(),
  public.get_user_admin_org_ids(),
  public.get_user_owner_org_ids(),
  public.enforce_id_immutability(),
  public.enforce_tenant_key_immutability(),
  public.enforce_import_batch_append_only(),
  public.guard_org_member_write(),
  public.purge_organization_children(),
  public.handle_new_organization(),
  public.set_updated_at(),
  public.set_import_batch_actor(),
  public.assert_org_kpi_access(),
  public.assert_kpi_code_available(),
  public.assert_absence_hours_within_day()
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_plausible_email(text) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.get_user_org_ids(),
  public.get_user_writable_org_ids(),
  public.get_user_admin_org_ids(),
  public.get_user_owner_org_ids()
TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.enforce_id_immutability(),
  public.enforce_tenant_key_immutability(),
  public.enforce_import_batch_append_only(),
  public.guard_org_member_write(),
  public.purge_organization_children(),
  public.handle_new_organization(),
  public.set_updated_at(),
  public.set_import_batch_actor(),
  public.assert_org_kpi_access(),
  public.assert_kpi_code_available(),
  public.assert_absence_hours_within_day()
TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Catalogue : 25 KPI système
-- DSL formula_json v1, jamais exécuté comme SQL.
--   ratio : numerator / denominator, puis * scale (omis = 1)
--   sum   : somme de période
--   stock : last_by_date, ne pas sommer
--   skill_channel_filter absent = tous les skills
--   agent_contract_days est une source virtuelle : une ligne par agent et
--   par jour de la période, weekly_contract_hours / divisor.
-- Les UUID sont stables d'un environnement à l'autre.
-- -----------------------------------------------------------------------------

INSERT INTO public.kpi_definitions (
  id,
  organization_id,
  code,
  name,
  description,
  channel_type,
  unit,
  direction,
  formula_json,
  is_system
)
VALUES
  (
    '00000000-0000-4000-8000-000000000001',
    NULL,
    'voice_sla',
    'QS / Niveau de service',
    $d$Part des contacts décrochés dans le délai seuil (sla_answered_count / offered_count). Le seuil est figé à l'import dans sla_threshold_sec (défaut 20 s) et n'est pas recalculé. Repère usuel voix : 80 % en 20 s.$d$,
    'voice',
    'percent',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"skill_channel_filter":["voice"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"sla_answered_count"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"offered_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000002',
    NULL,
    'voice_aht',
    'DMT — Durée moyenne de traitement',
    $d$Conversation + mise en attente + post-appel, divisés par les contacts traités. Mesure agent, pas un taux stocké.$d$,
    'voice',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["voice"],"numerator":{"op":"add","terms":[{"op":"sum","source":"fact_agent_daily","field":"talk_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"hold_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"acw_time_sec"}]},"denominator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000003',
    NULL,
    'voice_att',
    'DMC — Durée moyenne de communication',
    $d$Temps de conversation seul (talk_time_sec / handled_count), hors hold et hors post-appel.$d$,
    'voice',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["voice"],"numerator":{"op":"sum","source":"fact_agent_daily","field":"talk_time_sec"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000004',
    NULL,
    'voice_acw',
    'Temps post-appel moyen',
    $d$After-call work moyen (acw_time_sec / handled_count).$d$,
    'voice',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["voice"],"numerator":{"op":"sum","source":"fact_agent_daily","field":"acw_time_sec"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000005',
    NULL,
    'voice_abandon_rate',
    'Taux d''abandon',
    $d$Contacts abandonnés avant décroché, rapportés aux contacts offerts. Repère usuel : inférieur à 5 %.$d$,
    'voice',
    'percent',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"skill_channel_filter":["voice"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"abandoned_count"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"offered_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000006',
    NULL,
    'voice_answer_rate',
    'Taux de décroché',
    $d$Contacts traités rapportés aux contacts offerts (handled_count / offered_count) au niveau de la file.$d$,
    'voice',
    'percent',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"skill_channel_filter":["voice"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"handled_count"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"offered_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000007',
    NULL,
    'voice_asa',
    'Temps d''attente moyen',
    $d$Attente moyenne des contacts répondus (wait_time_total_sec / handled_count). wait_time_total_sec cumule uniquement l'attente des contacts décrochés.$d$,
    'voice',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["voice"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"wait_time_total_sec"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000008',
    NULL,
    'voice_occupancy',
    'Taux d''occupation',
    $d$Temps de traitement / (temps de traitement + temps disponible). Les temps d'état ne doivent pas être dupliqués sur plusieurs skills du même agent le même jour. Repère usuel : 80 à 88 %, la cible fine est dans org_kpi_settings.$d$,
    'voice',
    'percent',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"skill_channel_filter":["voice"],"numerator":{"op":"add","terms":[{"op":"sum","source":"fact_agent_daily","field":"talk_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"hold_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"acw_time_sec"}]},"denominator":{"op":"add","terms":[{"op":"sum","source":"fact_agent_daily","field":"talk_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"hold_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"acw_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"available_time_sec"}]},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000009',
    NULL,
    'chat_frt',
    'Temps de première réponse',
    $d$Délai moyen de première réponse chat. Compteurs additifs custom_metrics.frt_sum_sec et frt_count sur fact_queue_daily.$d$,
    'chat',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["chat"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"custom_metrics.frt_sum_sec"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"custom_metrics.frt_count"},"null_if_denominator_zero":true,"requires_custom_metrics":["frt_sum_sec","frt_count"]}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000010',
    NULL,
    'chat_session_aht',
    'Durée moyenne de session',
    $d$Même définition que la DMT, filtrée chat : (talk + hold + acw) / sessions traitées.$d$,
    'chat',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["chat"],"numerator":{"op":"add","terms":[{"op":"sum","source":"fact_agent_daily","field":"talk_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"hold_time_sec"},{"op":"sum","source":"fact_agent_daily","field":"acw_time_sec"}]},"denominator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000011',
    NULL,
    'chat_concurrency',
    'Sessions simultanées',
    $d$Concurrence moyenne. Déposer concurrency_weighted_sum et concurrency_samples (additifs) dans custom_metrics : le ratio des sommes est une moyenne pondérée. Indicateur de charge, cible dans org_kpi_settings.$d$,
    'chat',
    'number',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["chat"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"custom_metrics.concurrency_weighted_sum"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"custom_metrics.concurrency_samples"},"null_if_denominator_zero":true,"requires_custom_metrics":["concurrency_weighted_sum","concurrency_samples"]}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000012',
    NULL,
    'mail_backlog',
    'Backlog',
    $d$Stock de dossiers ouverts en fin de journée, e-mail et back-office. Non additif : la formule retient la dernière date de la période, elle ne somme pas les stocks.$d$,
    'email',
    'number',
    'lower_is_better',
    $j${"version":1,"aggregation":"stock","skill_channel_filter":["email","backoffice"],"value":{"op":"last_by_date","source":"fact_queue_daily","field":"backlog_count"}}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000013',
    NULL,
    'mail_resolution_time',
    'Délai moyen de résolution',
    $d$Délai moyen de résolution e-mail et back-office. Compteurs additifs custom_metrics.resolution_time_sum_sec et resolution_count sur fact_queue_daily.$d$,
    'email',
    'seconds',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","skill_channel_filter":["email","backoffice"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"custom_metrics.resolution_time_sum_sec"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"custom_metrics.resolution_count"},"null_if_denominator_zero":true,"requires_custom_metrics":["resolution_time_sum_sec","resolution_count"]}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000014',
    NULL,
    'mail_reopen_rate',
    'Taux de réouverture',
    $d$Dossiers rouverts rapportés aux dossiers traités (reopened_count / handled_count), e-mail et back-office.$d$,
    'email',
    'percent',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"skill_channel_filter":["email","backoffice"],"numerator":{"op":"sum","source":"fact_queue_daily","field":"reopened_count"},"denominator":{"op":"sum","source":"fact_queue_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000015',
    NULL,
    'mail_handled_volume',
    'Volumes traités',
    $d$Dossiers traités sur la période (somme de handled_count au niveau file), e-mail et back-office.$d$,
    'email',
    'number',
    'higher_is_better',
    $j${"version":1,"aggregation":"sum","skill_channel_filter":["email","backoffice"],"value":{"op":"sum","source":"fact_queue_daily","field":"handled_count"}}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000016',
    NULL,
    'csat',
    'CSAT',
    $d$Note moyenne de satisfaction (csat_score_sum / csat_responses_count), tous canaux. L'échelle reste celle de la source : le KPI ne la normalise pas.$d$,
    'quality',
    'score',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","numerator":{"op":"sum","source":"fact_agent_daily","field":"csat_score_sum"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"csat_responses_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000017',
    NULL,
    'qa_score',
    'Note qualité',
    $d$Note moyenne des évaluations (qa_score_sum / qa_eval_count), tous canaux. L'échelle est celle de la grille d'évaluation.$d$,
    'quality',
    'score',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","numerator":{"op":"sum","source":"fact_agent_daily","field":"qa_score_sum"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"qa_eval_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000018',
    NULL,
    'fcr_rate',
    'FCR — Résolution au premier contact',
    $d$Part des contacts résolus au premier contact (fcr_count / handled_count), tous canaux.$d$,
    'quality',
    'percent',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"numerator":{"op":"sum","source":"fact_agent_daily","field":"fcr_count"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000019',
    NULL,
    'transfer_rate',
    'Taux de transfert',
    $d$Part des contacts transférés (transfers_count / handled_count), tous canaux.$d$,
    'quality',
    'percent',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"numerator":{"op":"sum","source":"fact_agent_daily","field":"transfers_count"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000020',
    NULL,
    'productivity_per_hour',
    'Productivité horaire',
    $d$Contacts traités par heure loggée (handled_count × 3600 / logged_time_sec). Les temps loggés ne doivent pas être dupliqués entre skills.$d$,
    'wfm',
    'number',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","scale":3600,"numerator":{"op":"sum","source":"fact_agent_daily","field":"handled_count"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"logged_time_sec"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000021',
    NULL,
    'absenteeism_rate',
    'Taux d''absentéisme',
    $d$Heures d'absence / heures contractuelles théoriques. Le dénominateur est une source virtuelle : contrat hebdomadaire courant / 5 jours ouvrés, par agent et par jour. Ce n'est pas un historique de contrat. En 7j/7, créer un KPI custom.$d$,
    'wfm',
    'percent',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"numerator":{"op":"sum","source":"agent_absences","field":"hours"},"denominator":{"op":"sum","source":"agent_contract_days","field":"weekly_contract_hours","divisor":5},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000022',
    NULL,
    'shrinkage_rate',
    'Shrinkage',
    $d$Proxy additif : (temps auxiliaire + absences) / (temps loggé + absences). Le shrinkage planifié (pause, formation, réunion) demande un planning, qui n'est pas dans ce schéma. Repère usuel : inférieur à 30 %.$d$,
    'wfm',
    'percent',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"numerator":{"op":"add","terms":[{"op":"sum","source":"fact_agent_daily","field":"aux_time_sec"},{"op":"mul","factor":3600,"term":{"op":"sum","source":"agent_absences","field":"hours"}}]},"denominator":{"op":"add","terms":[{"op":"sum","source":"fact_agent_daily","field":"logged_time_sec"},{"op":"mul","factor":3600,"term":{"op":"sum","source":"agent_absences","field":"hours"}}]},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000023',
    NULL,
    'schedule_adherence',
    'Adhérence au planning',
    $d$Temps passé dans l'état planifié / temps planifié. Compteurs additifs custom_metrics.adherence_in_adherence_sec et adherence_scheduled_sec sur fact_agent_daily. Repère usuel : supérieur à 90 %.$d$,
    'wfm',
    'percent',
    'higher_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"numerator":{"op":"sum","source":"fact_agent_daily","field":"custom_metrics.adherence_in_adherence_sec"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"custom_metrics.adherence_scheduled_sec"},"null_if_denominator_zero":true,"requires_custom_metrics":["adherence_in_adherence_sec","adherence_scheduled_sec"]}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000024',
    NULL,
    'aux_rate',
    'Taux de temps auxiliaire',
    $d$Part du temps loggé passée en auxiliaire (aux_time_sec / logged_time_sec). Même contrat anti-doublon que l'occupation.$d$,
    'wfm',
    'percent',
    'lower_is_better',
    $j${"version":1,"aggregation":"ratio","scale":100,"numerator":{"op":"sum","source":"fact_agent_daily","field":"aux_time_sec"},"denominator":{"op":"sum","source":"fact_agent_daily","field":"logged_time_sec"},"null_if_denominator_zero":true}$j$::jsonb,
    true
  ),
  (
    '00000000-0000-4000-8000-000000000025',
    NULL,
    'offered_volume',
    'Volume offert',
    $d$Contacts offerts sur la période, tous canaux (somme de offered_count). Volume de demande : la direction sert le tri, la cible éventuelle vit dans org_kpi_settings.$d$,
    'all',
    'number',
    'higher_is_better',
    $j${"version":1,"aggregation":"sum","value":{"op":"sum","source":"fact_queue_daily","field":"offered_count"}}$j$::jsonb,
    true
  );

-- -----------------------------------------------------------------------------
-- RLS
-- Activée après le seed : le rôle de migration n'a pas à porter un JWT
-- pour insérer le catalogue, y compris si FORCE RLS s'applique au owner.
--
-- Tables opérationnelles (boucle) : activities, skills, teams, agents,
-- agent_assignments, agent_skills, agent_absences, fact_agent_daily,
-- fact_queue_daily.
--   SELECT  organization_id ∈ get_user_org_ids()
--   INSERT  organization_id ∈ get_user_writable_org_ids()
--   UPDATE  USING + WITH CHECK sur get_user_writable_org_ids()
--   DELETE  organization_id ∈ get_user_writable_org_ids()
-- -----------------------------------------------------------------------------

DO $policies$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'activities',
    'skills',
    'teams',
    'agents',
    'agent_assignments',
    'agent_skills',
    'agent_absences',
    'fact_agent_daily',
    'fact_queue_daily'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (organization_id IN (SELECT public.get_user_org_ids()))',
      t || '_select',
      t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()))',
      t || '_insert',
      t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (organization_id IN (SELECT public.get_user_writable_org_ids())) WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()))',
      t || '_update',
      t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (organization_id IN (SELECT public.get_user_writable_org_ids()))',
      t || '_delete',
      t
    );
  END LOOP;
END
$policies$;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;

CREATE POLICY organizations_select
  ON public.organizations
  FOR SELECT
  TO authenticated
  USING (id IN (SELECT public.get_user_org_ids()));

CREATE POLICY organizations_insert
  ON public.organizations
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY organizations_update
  ON public.organizations
  FOR UPDATE
  TO authenticated
  USING (id IN (SELECT public.get_user_admin_org_ids()))
  WITH CHECK (id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY organizations_delete
  ON public.organizations
  FOR DELETE
  TO authenticated
  USING (id IN (SELECT public.get_user_owner_org_ids()));

ALTER TABLE public.org_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_members FORCE ROW LEVEL SECURITY;

CREATE POLICY org_members_select
  ON public.org_members
  FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));

CREATE POLICY org_members_insert
  ON public.org_members
  FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_members_update
  ON public.org_members
  FOR UPDATE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_members_delete
  ON public.org_members
  FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()));

ALTER TABLE public.kpi_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kpi_definitions FORCE ROW LEVEL SECURITY;

CREATE POLICY kpi_definitions_select
  ON public.kpi_definitions
  FOR SELECT
  TO authenticated
  USING (
    (
      organization_id IS NULL
      AND EXISTS (SELECT 1 FROM public.get_user_org_ids())
    )
    OR organization_id IN (SELECT public.get_user_org_ids())
  );

CREATE POLICY kpi_definitions_insert
  ON public.kpi_definitions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    is_system = false
    AND organization_id IS NOT NULL
    AND organization_id IN (SELECT public.get_user_admin_org_ids())
  );

CREATE POLICY kpi_definitions_update
  ON public.kpi_definitions
  FOR UPDATE
  TO authenticated
  USING (
    is_system = false
    AND organization_id IN (SELECT public.get_user_admin_org_ids())
  )
  WITH CHECK (
    is_system = false
    AND organization_id IS NOT NULL
    AND organization_id IN (SELECT public.get_user_admin_org_ids())
  );

CREATE POLICY kpi_definitions_delete
  ON public.kpi_definitions
  FOR DELETE
  TO authenticated
  USING (
    is_system = false
    AND organization_id IN (SELECT public.get_user_admin_org_ids())
  );

ALTER TABLE public.org_kpi_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_kpi_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY org_kpi_settings_select
  ON public.org_kpi_settings
  FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));

CREATE POLICY org_kpi_settings_insert
  ON public.org_kpi_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_kpi_settings_update
  ON public.org_kpi_settings
  FOR UPDATE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()))
  WITH CHECK (organization_id IN (SELECT public.get_user_admin_org_ids()));

CREATE POLICY org_kpi_settings_delete
  ON public.org_kpi_settings
  FOR DELETE
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_admin_org_ids()));

ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches FORCE ROW LEVEL SECURITY;

CREATE POLICY import_batches_select
  ON public.import_batches
  FOR SELECT
  TO authenticated
  USING (organization_id IN (SELECT public.get_user_org_ids()));

CREATE POLICY import_batches_insert
  ON public.import_batches
  FOR INSERT
  TO authenticated
  WITH CHECK (organization_id IN (SELECT public.get_user_writable_org_ids()));

-- -----------------------------------------------------------------------------
-- Garde-fous de migration : le script échoue si le contrat n'est pas tenu.
-- -----------------------------------------------------------------------------

DO $assert$
DECLARE
  v_tables text[] := ARRAY[
    'organizations',
    'org_members',
    'activities',
    'skills',
    'teams',
    'agents',
    'agent_assignments',
    'agent_skills',
    'agent_absences',
    'fact_agent_daily',
    'fact_queue_daily',
    'kpi_definitions',
    'org_kpi_settings',
    'import_batches'
  ];
  v_missing text;
  v_policy_count integer;
BEGIN
  IF (
    SELECT count(*)
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname = ANY (v_tables)
  ) <> 14 THEN
    RAISE EXCEPTION 'Le schéma doit contenir exactement 14 tables métier';
  END IF;

  SELECT string_agg(c.relname, ', ' ORDER BY c.relname)
    INTO v_missing
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY (v_tables)
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'RLS FORCE absente sur : %', v_missing;
  END IF;

  SELECT count(*)
    INTO v_policy_count
  FROM pg_policy AS p
  JOIN pg_class AS c ON c.oid = p.polrelid
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY (v_tables);

  IF v_policy_count <> 54 THEN
    RAISE EXCEPTION 'Nombre de policies RLS inattendu : % (attendu 54)', v_policy_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policy AS p
    JOIN pg_class AS c ON c.oid = p.polrelid
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'import_batches'
      AND p.polcmd IN ('w', 'd', '*')
  ) THEN
    RAISE EXCEPTION 'import_batches doit rester sans policy UPDATE, DELETE ou ALL';
  END IF;

  SELECT string_agg(req.name, ', ' ORDER BY req.name)
    INTO v_missing
  FROM (
    VALUES
      ('organizations_slug_key'),
      ('org_members_org_user_key'),
      ('activities_org_code_key'),
      ('activities_id_org_key'),
      ('skills_org_code_key'),
      ('skills_id_org_key'),
      ('skills_activity_same_org_fkey'),
      ('agents_org_employee_code_key'),
      ('agents_id_org_key'),
      ('agent_skills_agent_skill_key'),
      ('agent_absences_natural_key'),
      ('agent_assignments_no_overlap'),
      ('fact_agent_daily_grain_key'),
      ('fact_agent_daily_agent_same_org_fkey'),
      ('fact_agent_daily_skill_same_org_fkey'),
      ('fact_agent_daily_org_agent_date_idx'),
      ('fact_agent_daily_org_skill_date_idx'),
      ('fact_queue_daily_grain_key'),
      ('fact_queue_daily_skill_same_org_fkey'),
      ('fact_queue_daily_org_skill_date_idx'),
      ('org_kpi_settings_org_kpi_key'),
      ('kpi_definitions_system_code_uidx'),
      ('kpi_definitions_org_code_uidx')
  ) AS req(name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_constraint AS c
    WHERE c.conname = req.name
    UNION ALL
    SELECT 1
    FROM pg_class AS i
    JOIN pg_namespace AS n ON n.oid = i.relnamespace
    WHERE n.nspname = 'public'
      AND i.relname = req.name
      AND i.relkind = 'i'
  );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Contraintes ou index manquants : %', v_missing;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'get_user_org_ids'
      AND p.prosecdef
  ) THEN
    RAISE EXCEPTION 'get_user_org_ids doit être SECURITY DEFINER';
  END IF;

  IF (
    SELECT count(*)
    FROM (
      VALUES
        ('00000000-0000-4000-8000-000000000001'::uuid, 'voice_sla', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000002'::uuid, 'voice_aht', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000003'::uuid, 'voice_att', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000004'::uuid, 'voice_acw', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000005'::uuid, 'voice_abandon_rate', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000006'::uuid, 'voice_answer_rate', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000007'::uuid, 'voice_asa', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000008'::uuid, 'voice_occupancy', 'voice'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000009'::uuid, 'chat_frt', 'chat'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000010'::uuid, 'chat_session_aht', 'chat'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000011'::uuid, 'chat_concurrency', 'chat'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000012'::uuid, 'mail_backlog', 'email'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000013'::uuid, 'mail_resolution_time', 'email'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000014'::uuid, 'mail_reopen_rate', 'email'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000015'::uuid, 'mail_handled_volume', 'email'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000016'::uuid, 'csat', 'quality'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000017'::uuid, 'qa_score', 'quality'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000018'::uuid, 'fcr_rate', 'quality'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000019'::uuid, 'transfer_rate', 'quality'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000020'::uuid, 'productivity_per_hour', 'wfm'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000021'::uuid, 'absenteeism_rate', 'wfm'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000022'::uuid, 'shrinkage_rate', 'wfm'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000023'::uuid, 'schedule_adherence', 'wfm'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000024'::uuid, 'aux_rate', 'wfm'::public.kpi_channel),
        ('00000000-0000-4000-8000-000000000025'::uuid, 'offered_volume', 'all'::public.kpi_channel)
    ) AS expected(id, code, channel_type)
    JOIN public.kpi_definitions AS k
      ON k.id = expected.id
     AND k.code = expected.code
     AND k.channel_type = expected.channel_type
     AND k.is_system
     AND k.organization_id IS NULL
     AND k.formula_json IS NOT NULL
  ) <> 25 THEN
    RAISE EXCEPTION 'Le catalogue système doit contenir exactement 25 KPI, UUID stables inclus';
  END IF;
END
$assert$;
