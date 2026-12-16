-- Pilotage & Perf : charte d'organisation, conseils KPI, objectifs par équipe.
-- RLS déjà activé et forcé sur organizations, kpi_definitions et org_kpi_settings.
-- Cette migration ne crée pas de table : elle réaffirme le FORCE RLS.

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS brand_primary_color text NOT NULL DEFAULT '#0F2D46',
  ADD COLUMN IF NOT EXISTS brand_secondary_color text NOT NULL DEFAULT '#F4C430',
  ADD COLUMN IF NOT EXISTS brand_logo_data_url text;

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_brand_primary_chk;
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_brand_primary_chk CHECK (
    brand_primary_color ~ '^#[0-9A-Fa-f]{6}$'
  );

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_brand_secondary_chk;
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_brand_secondary_chk CHECK (
    brand_secondary_color ~ '^#[0-9A-Fa-f]{6}$'
  );

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_brand_logo_chk;
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_brand_logo_chk CHECK (
    brand_logo_data_url IS NULL
    OR (
      brand_logo_data_url LIKE 'data:image/%'
      AND char_length(brand_logo_data_url) BETWEEN 16 AND 1500000
    )
  );

COMMENT ON COLUMN public.organizations.brand_primary_color IS
  'Couleur principale du kit marque, utilisée à l''impression et dans les exports.';
COMMENT ON COLUMN public.organizations.brand_secondary_color IS
  'Couleur d''accent du kit marque.';
COMMENT ON COLUMN public.organizations.brand_logo_data_url IS
  'Logo converti en data URL dans le navigateur. Jamais stocké hors de la ligne organisation.';

ALTER TABLE public.kpi_definitions
  ADD COLUMN IF NOT EXISTS business_tip text,
  ADD COLUMN IF NOT EXISTS source_columns_hint text;

ALTER TABLE public.kpi_definitions
  DROP CONSTRAINT IF EXISTS kpi_definitions_business_tip_chk;
ALTER TABLE public.kpi_definitions
  ADD CONSTRAINT kpi_definitions_business_tip_chk CHECK (
    business_tip IS NULL OR char_length(btrim(business_tip)) BETWEEN 1 AND 500
  );

ALTER TABLE public.kpi_definitions
  DROP CONSTRAINT IF EXISTS kpi_definitions_source_hint_chk;
ALTER TABLE public.kpi_definitions
  ADD CONSTRAINT kpi_definitions_source_hint_chk CHECK (
    source_columns_hint IS NULL OR char_length(btrim(source_columns_hint)) BETWEEN 1 AND 240
  );

COMMENT ON COLUMN public.kpi_definitions.business_tip IS
  'Conseil Data affiché dans le dictionnaire. Lecture seule pour les KPI système.';
COMMENT ON COLUMN public.kpi_definitions.source_columns_hint IS
  'Colonnes Data Hub attendues, séparées par un point-virgule.';

UPDATE public.kpi_definitions AS kpi
SET
  business_tip = seed.tip,
  source_columns_hint = seed.hint
FROM (
  VALUES
    ('voice_sla', 'Visez 80 % en 20 s. Un QS qui tient avec un abandon bas indique une file bien dimensionnée.', 'Appels offerts ; Appels répondus dans le seuil'),
    ('voice_aht', 'La DMT se pilote avec le volume, pas seule. Une baisse brutale peut signaler des raccrochés trop tôt.', 'Temps de communication ; Temps de garde ; Temps d''ACW ; Appels traités'),
    ('voice_att', 'La DMC isole la conversation. Si elle monte alors que l''ACW baisse, le traitement se fait en ligne.', 'Temps de communication ; Appels traités'),
    ('voice_acw', 'Un post-appel long est souvent un problème d''outil ou de script, pas de débit.', 'Temps d''ACW ; Appels traités'),
    ('voice_abandon_rate', 'Gardez l''abandon sous 5 %. Au-dessus, le QS peut sembler bon parce que les impatients sont partis.', 'Appels abandonnés ; Appels offerts'),
    ('voice_answer_rate', 'Le décroché complète le QS : il dit si la file a bien pris les appels, pas seulement vite.', 'Appels traités ; Appels offerts'),
    ('voice_asa', 'L''ASA ne compte que l''attente des appels décrochés. Croisez-le avec l''abandon.', 'Temps d''attente total ; Appels traités'),
    ('voice_occupancy', 'Entre 80 et 88 %, le plateau est chargé sans saturer. Au-delà, l''ACW et le QS se dégradent.', 'Temps de traitement ; Temps disponible'),
    ('chat_frt', 'La première réponse chat conditionne la CSAT plus que la durée totale de session.', 'Somme des premières réponses ; Nombre de premières réponses'),
    ('chat_session_aht', 'Une session longue avec une bonne concurrence peut rester productive. Regardez les deux ensemble.', 'Temps de session ; Sessions traitées'),
    ('chat_concurrency', 'La concurrence moyenne dit combien de chats un conseiller tient vraiment, pas le maximum théorique.', 'Somme pondérée de concurrence ; Échantillons'),
    ('mail_backlog', 'Le backlog est un stock de fin de journée. Ne l''additionnez pas sur la semaine.', 'Backlog fin de journée'),
    ('mail_resolution_time', 'Le délai de résolution se lit avec le backlog : un stock qui grossit allonge mécaniquement le délai.', 'Somme des délais ; Dossiers résolus'),
    ('mail_reopen_rate', 'Une réouverture élevée annule le gain de productivité. Visez la qualité du premier traitement.', 'Dossiers rouverts ; Dossiers traités'),
    ('mail_handled_volume', 'Le volume traité se compare au volume offert et au stock, pas à lui seul.', 'Dossiers traités'),
    ('csat', 'Gardez l''échelle de la source. Un 4,2 / 5 n''est pas un 84 %.', 'Somme des notes ; Nombre de réponses'),
    ('qa_score', 'La note QA se lit sur la grille d''évaluation, pas comme un pourcentage sauf si la grille est sur 100.', 'Somme des notes QA ; Nombre d''évaluations'),
    ('fcr_rate', 'Le FCR doit monter sans faire monter les réouvertures ni les transferts.', 'Contacts résolus au premier contact ; Contacts traités'),
    ('transfer_rate', 'Un transfert n''est pas toujours un échec, mais un taux qui dérive signale un mauvais routage ou un manque de skill.', 'Transferts ; Contacts traités'),
    ('productivity_per_hour', 'Contacts par heure loggée. Le temps loggé ne se somme pas sur plusieurs skills du même agent et du même jour.', 'Contacts traités ; Temps loggé'),
    ('absenteeism_rate', 'Heures d''absence validées rapportées au contrat théorique (hebdo / 5). Ce n''est pas le shrinkage planifié.', 'Heures d''absence ; Heures contractuelles'),
    ('shrinkage_rate', 'Proxy temps auxiliaire + absences. Le shrinkage de planning (réunion, formation) se lit dans People.', 'Temps auxiliaire ; Heures d''absence ; Temps loggé'),
    ('schedule_adherence', 'Au-dessus de 90 %, le réalisé colle au plan. En dessous, le besoin net du WFM est faux.', 'Temps dans l''état planifié ; Temps planifié'),
    ('aux_rate', 'Le temps auxiliaire est un état, pas un volume. Il ne se duplique pas entre skills du même jour.', 'Temps auxiliaire ; Temps loggé'),
    ('offered_volume', 'Le volume offert est la demande. Il sert de dénominateur au QS, au décroché et à l''abandon.', 'Contacts offerts')
) AS seed(code, tip, hint)
WHERE kpi.code = seed.code
  AND kpi.organization_id IS NULL
  AND kpi.is_system = true;

ALTER TABLE public.org_kpi_settings
  ADD COLUMN IF NOT EXISTS team_id uuid;

ALTER TABLE public.org_kpi_settings
  DROP CONSTRAINT IF EXISTS org_kpi_settings_team_id_fkey;
ALTER TABLE public.org_kpi_settings
  ADD CONSTRAINT org_kpi_settings_team_id_fkey
  FOREIGN KEY (team_id)
  REFERENCES public.teams (id)
  ON DELETE CASCADE;

ALTER TABLE public.org_kpi_settings
  DROP CONSTRAINT IF EXISTS org_kpi_settings_org_kpi_key;

ALTER TABLE public.org_kpi_settings
  DROP CONSTRAINT IF EXISTS org_kpi_settings_org_team_kpi_key;
ALTER TABLE public.org_kpi_settings
  ADD CONSTRAINT org_kpi_settings_org_team_kpi_key
  UNIQUE NULLS NOT DISTINCT (organization_id, team_id, kpi_id);

COMMENT ON COLUMN public.org_kpi_settings.team_id IS
  'NULL = objectif par défaut de l''organisation. Renseigné = objectif de cette équipe, prioritaire sur le défaut.';

CREATE OR REPLACE FUNCTION public.assert_kpi_setting_team()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.team_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.teams AS team
    WHERE team.id = NEW.team_id
      AND team.organization_id = NEW.organization_id
  ) THEN
    RAISE EXCEPTION 'team_id does not belong to the organization'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_org_kpi_settings_20_team ON public.org_kpi_settings;
CREATE TRIGGER trg_org_kpi_settings_20_team
  BEFORE INSERT OR UPDATE OF team_id, organization_id
  ON public.org_kpi_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.assert_kpi_setting_team();

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.kpi_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kpi_definitions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.org_kpi_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_kpi_settings FORCE ROW LEVEL SECURITY;
