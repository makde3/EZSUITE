/**
 * Types alignés sur les migrations `001_ez_suite_core_schema.sql`,
 * `002_data_hub_ingestion.sql`, `003_create_org_rpc.sql`, `004_people_module_schema.sql`
 * `005_perf_module_enhancements.sql`, `006_wfm_scenarios.sql`
 * et `007_user_onboarding.sql`.
 * Compatibles avec `createClient<Database>()`.
 *
 * Les taux ne sont pas des colonnes : ils se calculent depuis `formula_json`.
 * Les temps d'état (`logged_time_sec`, `available_time_sec`, `aux_time_sec`)
 * ne doivent pas être dupliqués sur plusieurs skills du même agent le même jour.
 * `backlog_count` et `sla_threshold_sec` ne se somment pas.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type KpiSkillChannel = 'voice' | 'chat' | 'email' | 'backoffice'

export type KpiMeasureSource =
  | 'fact_agent_daily'
  | 'fact_queue_daily'
  | 'agent_absences'
  | 'agent_contract_days'

/** DSL fermé stocké dans `kpi_definitions.formula_json`. Ce n'est pas du SQL. */
export type KpiTerm =
  | {
      op: 'sum' | 'avg' | 'last_by_date'
      source: KpiMeasureSource
      field: string
      /** Diviseur constant appliqué à la somme. `weekly_contract_hours` / 5 = jour ouvré. */
      divisor?: number
    }
  | {
      op: 'add'
      terms: KpiTerm[]
    }
  | {
      op: 'mul'
      factor: number
      term: KpiTerm
    }

export type KpiFormula = {
  version: 1
  skill_channel_filter?: KpiSkillChannel[]
  requires_custom_metrics?: string[]
  null_if_denominator_zero?: boolean
} & (
  | {
      aggregation: 'ratio'
      numerator: KpiTerm
      denominator: KpiTerm
      /** Multiplicateur après la division. 100 = pourcentage, 3600 = par heure. */
      scale?: number
    }
  | {
      aggregation: 'sum' | 'stock'
      value: KpiTerm
    }
)

/**
 * Clés additives attendues dans `custom_metrics`.
 * Une moyenne se reconstruit par somme / somme.
 */
export const CUSTOM_METRIC_KEYS = {
  frtSumSec: 'frt_sum_sec',
  frtCount: 'frt_count',
  concurrencyWeightedSum: 'concurrency_weighted_sum',
  concurrencySamples: 'concurrency_samples',
  resolutionTimeSumSec: 'resolution_time_sum_sec',
  resolutionCount: 'resolution_count',
  adherenceInAdherenceSec: 'adherence_in_adherence_sec',
  adherenceScheduledSec: 'adherence_scheduled_sec',
} as const

/** Cibles `onConflict` pour les UPSERT PostgREST. */
export const UPSERT_CONFLICT = {
  activities: 'organization_id,code',
  skills: 'organization_id,code',
  agents: 'organization_id,employee_code',
  agentSkills: 'agent_id,skill_id',
  agentAbsences: 'organization_id,agent_id,date,absence_type',
  orgHolidays: 'organization_id,date',
  wfmActivityCodes: 'organization_id,code',
  agentSchedules: 'organization_id,agent_id,date',
  factAgentDaily: 'organization_id,date,agent_id,skill_id',
  factQueueDaily: 'organization_id,date,skill_id',
  orgKpiSettings: 'organization_id,team_id,kpi_id',
  wfmScenarios: 'organization_id,name',
  orgMembers: 'organization_id,user_id',
  importMappingTemplates: 'organization_id,name',
  orgApiKeys: 'key_hash',
  userOnboarding: 'user_id,organization_id',
} as const

/** UUID stables du catalogue système, identiques à la migration. */
export const SYSTEM_KPI_IDS = {
  voice_sla: '00000000-0000-4000-8000-000000000001',
  voice_aht: '00000000-0000-4000-8000-000000000002',
  voice_att: '00000000-0000-4000-8000-000000000003',
  voice_acw: '00000000-0000-4000-8000-000000000004',
  voice_abandon_rate: '00000000-0000-4000-8000-000000000005',
  voice_answer_rate: '00000000-0000-4000-8000-000000000006',
  voice_asa: '00000000-0000-4000-8000-000000000007',
  voice_occupancy: '00000000-0000-4000-8000-000000000008',
  chat_frt: '00000000-0000-4000-8000-000000000009',
  chat_session_aht: '00000000-0000-4000-8000-000000000010',
  chat_concurrency: '00000000-0000-4000-8000-000000000011',
  mail_backlog: '00000000-0000-4000-8000-000000000012',
  mail_resolution_time: '00000000-0000-4000-8000-000000000013',
  mail_reopen_rate: '00000000-0000-4000-8000-000000000014',
  mail_handled_volume: '00000000-0000-4000-8000-000000000015',
  csat: '00000000-0000-4000-8000-000000000016',
  qa_score: '00000000-0000-4000-8000-000000000017',
  fcr_rate: '00000000-0000-4000-8000-000000000018',
  transfer_rate: '00000000-0000-4000-8000-000000000019',
  productivity_per_hour: '00000000-0000-4000-8000-000000000020',
  absenteeism_rate: '00000000-0000-4000-8000-000000000021',
  shrinkage_rate: '00000000-0000-4000-8000-000000000022',
  schedule_adherence: '00000000-0000-4000-8000-000000000023',
  aux_rate: '00000000-0000-4000-8000-000000000024',
  offered_volume: '00000000-0000-4000-8000-000000000025',
} as const

export type SystemKpiCode = keyof typeof SYSTEM_KPI_IDS

export type Database = {
  public: {
    Tables: {
      organizations: {
        Row: {
          id: string
          name: string
          slug: string
          employee_prefix: string
          standard_day_hours: number
          brand_primary_color: string
          brand_secondary_color: string
          brand_logo_data_url: string | null
          created_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          employee_prefix?: string
          standard_day_hours?: number
          brand_primary_color?: string
          brand_secondary_color?: string
          brand_logo_data_url?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          employee_prefix?: string
          standard_day_hours?: number
          brand_primary_color?: string
          brand_secondary_color?: string
          brand_logo_data_url?: string | null
          created_at?: string
        }
        Relationships: []
      }
      org_members: {
        Row: {
          id: string
          organization_id: string
          user_id: string
          role: Database['public']['Enums']['org_role']
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          user_id: string
          role: Database['public']['Enums']['org_role']
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          user_id?: string
          role?: Database['public']['Enums']['org_role']
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'org_members_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'org_members_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      activities: {
        Row: {
          id: string
          organization_id: string
          code: string
          name: string
          channel_type: Database['public']['Enums']['activity_channel']
          is_active: boolean
        }
        Insert: {
          id?: string
          organization_id: string
          code: string
          name: string
          channel_type: Database['public']['Enums']['activity_channel']
          is_active?: boolean
        }
        Update: {
          id?: string
          organization_id?: string
          code?: string
          name?: string
          channel_type?: Database['public']['Enums']['activity_channel']
          is_active?: boolean
        }
        Relationships: [
          {
            foreignKeyName: 'activities_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      skills: {
        Row: {
          id: string
          organization_id: string
          activity_id: string
          code: string
          name: string
          is_active: boolean
        }
        Insert: {
          id?: string
          organization_id: string
          activity_id: string
          code: string
          name: string
          is_active?: boolean
        }
        Update: {
          id?: string
          organization_id?: string
          activity_id?: string
          code?: string
          name?: string
          is_active?: boolean
        }
        Relationships: [
          {
            foreignKeyName: 'skills_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'skills_activity_same_org_fkey'
            columns: ['activity_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'activities'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      teams: {
        Row: {
          id: string
          organization_id: string
          code: string | null
          name: string
          manager_name: string | null
          manager_email: string | null
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          code?: string | null
          name: string
          manager_name?: string | null
          manager_email?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          code?: string | null
          name?: string
          manager_name?: string | null
          manager_email?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'teams_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      agents: {
        Row: {
          id: string
          organization_id: string
          employee_code: string
          full_name: string
          email: string | null
          weekly_contract_hours: number
          status: Database['public']['Enums']['agent_status']
          needs_completion: boolean
          site: string | null
          contract_type: string
          entry_date: string | null
          productive_rate: number
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          employee_code: string
          full_name: string
          email?: string | null
          weekly_contract_hours?: number
          status: Database['public']['Enums']['agent_status']
          needs_completion?: boolean
          site?: string | null
          contract_type?: string
          entry_date?: string | null
          productive_rate?: number
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          employee_code?: string
          full_name?: string
          email?: string | null
          weekly_contract_hours?: number
          status?: Database['public']['Enums']['agent_status']
          needs_completion?: boolean
          site?: string | null
          contract_type?: string
          entry_date?: string | null
          productive_rate?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'agents_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      agent_assignments: {
        Row: {
          id: string
          organization_id: string
          agent_id: string
          team_id: string
          start_date: string
          end_date: string | null
        }
        Insert: {
          id?: string
          organization_id: string
          agent_id: string
          team_id: string
          start_date: string
          end_date?: string | null
        }
        Update: {
          id?: string
          organization_id?: string
          agent_id?: string
          team_id?: string
          start_date?: string
          end_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'agent_assignments_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'agent_assignments_agent_same_org_fkey'
            columns: ['agent_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'agents'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'agent_assignments_team_same_org_fkey'
            columns: ['team_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'teams'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      agent_skills: {
        Row: {
          id: string
          organization_id: string
          agent_id: string
          skill_id: string
          acquired_date: string
          proficiency_level: number
        }
        Insert: {
          id?: string
          organization_id: string
          agent_id: string
          skill_id: string
          acquired_date: string
          proficiency_level?: number
        }
        Update: {
          id?: string
          organization_id?: string
          agent_id?: string
          skill_id?: string
          acquired_date?: string
          proficiency_level?: number
        }
        Relationships: [
          {
            foreignKeyName: 'agent_skills_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'agent_skills_agent_same_org_fkey'
            columns: ['agent_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'agents'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'agent_skills_skill_same_org_fkey'
            columns: ['skill_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'skills'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      agent_absences: {
        Row: {
          id: string
          organization_id: string
          agent_id: string
          date: string
          absence_type: string
          hours: number
          status: string
          day_part: string
        }
        Insert: {
          id?: string
          organization_id: string
          agent_id: string
          date: string
          absence_type: string
          hours: number
          status?: string
          day_part?: string
        }
        Update: {
          id?: string
          organization_id?: string
          agent_id?: string
          date?: string
          absence_type?: string
          hours?: number
          status?: string
          day_part?: string
        }
        Relationships: [
          {
            foreignKeyName: 'agent_absences_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'agent_absences_agent_same_org_fkey'
            columns: ['agent_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'agents'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      org_holidays: {
        Row: {
          id: string
          organization_id: string
          date: string
          name: string
          is_unworked: boolean
        }
        Insert: {
          id?: string
          organization_id: string
          date: string
          name: string
          is_unworked?: boolean
        }
        Update: {
          id?: string
          organization_id?: string
          date?: string
          name?: string
          is_unworked?: boolean
        }
        Relationships: []
      }
      wfm_activity_codes: {
        Row: {
          id: string
          organization_id: string
          code: string
          name: string
          is_productive: boolean
        }
        Insert: {
          id?: string
          organization_id: string
          code: string
          name: string
          is_productive?: boolean
        }
        Update: {
          id?: string
          organization_id?: string
          code?: string
          name?: string
          is_productive?: boolean
        }
        Relationships: []
      }
      wfm_scenarios: {
        Row: {
          id: string
          organization_id: string
          name: string
          horizon_months: number
          forecast_model: string
          queue_params: Json
          event_adjustments: Json
          manual_fte_overrides: Json
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          name?: string
          horizon_months?: number
          forecast_model?: string
          queue_params?: Json
          event_adjustments?: Json
          manual_fte_overrides?: Json
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          name?: string
          horizon_months?: number
          forecast_model?: string
          queue_params?: Json
          event_adjustments?: Json
          manual_fte_overrides?: Json
          updated_at?: string
        }
        Relationships: []
      }
      user_onboarding: {
        Row: {
          id: string
          user_id: string
          organization_id: string
          data_hub_imported: boolean
          people_configured: boolean
          forecast_generated: boolean
          plan_adjusted_exported: boolean
          guide_visible: boolean
          guide_collapsed: boolean
          active_tip: string | null
          completed_at: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          organization_id: string
          data_hub_imported?: boolean
          people_configured?: boolean
          forecast_generated?: boolean
          plan_adjusted_exported?: boolean
          guide_visible?: boolean
          guide_collapsed?: boolean
          active_tip?: string | null
          completed_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          organization_id?: string
          data_hub_imported?: boolean
          people_configured?: boolean
          forecast_generated?: boolean
          plan_adjusted_exported?: boolean
          guide_visible?: boolean
          guide_collapsed?: boolean
          active_tip?: string | null
          completed_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'user_onboarding_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      agent_schedules: {
        Row: {
          id: string
          organization_id: string
          agent_id: string
          date: string
          shift_code: string
          start_time: string | null
          end_time: string | null
          break_start: string | null
          break_end: string | null
          intraday_activities: Json
        }
        Insert: {
          id?: string
          organization_id: string
          agent_id: string
          date: string
          shift_code: string
          start_time?: string | null
          end_time?: string | null
          break_start?: string | null
          break_end?: string | null
          intraday_activities?: Json
        }
        Update: {
          id?: string
          organization_id?: string
          agent_id?: string
          date?: string
          shift_code?: string
          start_time?: string | null
          end_time?: string | null
          break_start?: string | null
          break_end?: string | null
          intraday_activities?: Json
        }
        Relationships: []
      }
      fact_agent_daily: {
        Row: {
          id: string
          organization_id: string
          date: string
          agent_id: string
          skill_id: string
          handled_count: number
          talk_time_sec: number
          hold_time_sec: number
          acw_time_sec: number
          logged_time_sec: number
          available_time_sec: number
          aux_time_sec: number
          transfers_count: number
          fcr_count: number
          csat_score_sum: number
          csat_responses_count: number
          qa_score_sum: number
          qa_eval_count: number
          custom_metrics: Json
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          date: string
          agent_id: string
          skill_id: string
          handled_count?: number
          talk_time_sec?: number
          hold_time_sec?: number
          acw_time_sec?: number
          logged_time_sec?: number
          available_time_sec?: number
          aux_time_sec?: number
          transfers_count?: number
          fcr_count?: number
          csat_score_sum?: number
          qa_score_sum?: number
          csat_responses_count?: number
          qa_eval_count?: number
          custom_metrics?: Json
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          date?: string
          agent_id?: string
          skill_id?: string
          handled_count?: number
          talk_time_sec?: number
          hold_time_sec?: number
          acw_time_sec?: number
          logged_time_sec?: number
          available_time_sec?: number
          aux_time_sec?: number
          transfers_count?: number
          fcr_count?: number
          csat_score_sum?: number
          csat_responses_count?: number
          qa_score_sum?: number
          qa_eval_count?: number
          custom_metrics?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fact_agent_daily_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'fact_agent_daily_agent_same_org_fkey'
            columns: ['agent_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'agents'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'fact_agent_daily_skill_same_org_fkey'
            columns: ['skill_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'skills'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      fact_queue_daily: {
        Row: {
          id: string
          organization_id: string
          date: string
          skill_id: string
          offered_count: number
          handled_count: number
          abandoned_count: number
          sla_answered_count: number
          sla_threshold_sec: number
          wait_time_total_sec: number
          backlog_count: number
          reopened_count: number
          custom_metrics: Json
          updated_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          date: string
          skill_id: string
          offered_count?: number
          handled_count?: number
          abandoned_count?: number
          sla_answered_count?: number
          sla_threshold_sec?: number
          wait_time_total_sec?: number
          backlog_count?: number
          reopened_count?: number
          custom_metrics?: Json
          updated_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          date?: string
          skill_id?: string
          offered_count?: number
          handled_count?: number
          abandoned_count?: number
          sla_answered_count?: number
          sla_threshold_sec?: number
          wait_time_total_sec?: number
          backlog_count?: number
          reopened_count?: number
          custom_metrics?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fact_queue_daily_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'fact_queue_daily_skill_same_org_fkey'
            columns: ['skill_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'skills'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      kpi_definitions: {
        Row: {
          id: string
          organization_id: string | null
          code: string
          name: string
          description: string
          channel_type: Database['public']['Enums']['kpi_channel']
          unit: Database['public']['Enums']['kpi_unit']
          direction: Database['public']['Enums']['kpi_direction']
          formula_json: Json | null
          is_system: boolean
          business_tip: string | null
          source_columns_hint: string | null
        }
        Insert: {
          id?: string
          organization_id?: string | null
          code: string
          name: string
          description: string
          channel_type: Database['public']['Enums']['kpi_channel']
          unit: Database['public']['Enums']['kpi_unit']
          direction: Database['public']['Enums']['kpi_direction']
          formula_json?: Json | null
          is_system?: boolean
          business_tip?: string | null
          source_columns_hint?: string | null
        }
        Update: {
          id?: string
          organization_id?: string | null
          code?: string
          name?: string
          description?: string
          channel_type?: Database['public']['Enums']['kpi_channel']
          unit?: Database['public']['Enums']['kpi_unit']
          direction?: Database['public']['Enums']['kpi_direction']
          formula_json?: Json | null
          is_system?: boolean
          business_tip?: string | null
          source_columns_hint?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'kpi_definitions_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      org_kpi_settings: {
        Row: {
          id: string
          organization_id: string
          kpi_id: string
          team_id: string | null
          is_active: boolean
          target_value: number | null
        }
        Insert: {
          id?: string
          organization_id: string
          kpi_id: string
          team_id?: string | null
          is_active?: boolean
          target_value?: number | null
        }
        Update: {
          id?: string
          organization_id?: string
          kpi_id?: string
          team_id?: string | null
          is_active?: boolean
          target_value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: 'org_kpi_settings_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'org_kpi_settings_kpi_id_fkey'
            columns: ['kpi_id']
            isOneToOne: false
            referencedRelation: 'kpi_definitions'
            referencedColumns: ['id']
          },
        ]
      }
      import_batches: {
        Row: {
          id: string
          organization_id: string
          source_type: Database['public']['Enums']['import_source']
          file_name: string | null
          rows_processed: number
          agents_auto_created: number
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          organization_id: string
          source_type: Database['public']['Enums']['import_source']
          file_name?: string | null
          rows_processed?: number
          agents_auto_created?: number
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          organization_id?: string
          source_type?: Database['public']['Enums']['import_source']
          file_name?: string | null
          rows_processed?: number
          agents_auto_created?: number
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'import_batches_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'import_batches_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      import_mapping_templates: {
        Row: {
          id: string
          organization_id: string
          name: string
          grain: Database['public']['Enums']['import_grain']
          mapping_json: Json
          deduplicate_state_times: boolean
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          name: string
          grain: Database['public']['Enums']['import_grain']
          mapping_json?: Json
          deduplicate_state_times?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          name?: string
          grain?: Database['public']['Enums']['import_grain']
          mapping_json?: Json
          deduplicate_state_times?: boolean
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'import_mapping_templates_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      org_api_keys: {
        Row: {
          id: string
          organization_id: string
          name: string
          key_hash: string
          key_prefix: string
          is_active: boolean
          last_used_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          organization_id: string
          name: string
          key_hash: string
          key_prefix: string
          is_active?: boolean
          last_used_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          organization_id?: string
          name?: string
          key_hash?: string
          key_prefix?: string
          is_active?: boolean
          last_used_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'org_api_keys_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      get_user_org_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_user_writable_org_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_user_admin_org_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_user_owner_org_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      upsert_agent_schedules: {
        Args: { p_rows: Json }
        Returns: number
      }
      is_plausible_email: {
        Args: { p_value: string }
        Returns: boolean
      }
      ingest_agent_daily_batch: {
        Args: {
          p_org_id: string
          p_rows: Json
          p_deduplicate_state_times: boolean
          p_source_type: string
          p_file_name: string | null
        }
        Returns: {
          rows_processed: number
          agents_auto_created: number
        }
      }
      create_organization_onboarding: {
        Args: {
          p_name: string
          p_slug: string
        }
        Returns: {
          id: string
          name: string
          slug: string
          created_at: string
        }
      }
      ingest_queue_daily_batch: {
        Args: {
          p_org_id: string
          p_rows: Json
          p_source_type: string
          p_file_name: string | null
        }
        Returns: {
          rows_processed: number
          agents_auto_created: number
        }
      }
    }
    Enums: {
      org_role: 'owner' | 'admin' | 'manager' | 'viewer'
      activity_channel: 'voice' | 'chat' | 'email' | 'backoffice'
      agent_status: 'active' | 'inactive' | 'onboarding'
      kpi_channel: 'voice' | 'chat' | 'email' | 'backoffice' | 'quality' | 'wfm' | 'all'
      kpi_unit: 'percent' | 'seconds' | 'number' | 'currency' | 'score'
      kpi_direction: 'higher_is_better' | 'lower_is_better'
      import_source: 'csv' | 'manual' | 'api'
      import_grain: 'agent_daily' | 'queue_daily'
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row']

export type TablesInsert<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Insert']

export type TablesUpdate<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Update']

export type Enums<T extends keyof Database['public']['Enums']> =
  Database['public']['Enums'][T]

export type Organization = Tables<'organizations'>
export type OrgMember = Tables<'org_members'>
export type Activity = Tables<'activities'>
export type Skill = Tables<'skills'>
export type Team = Tables<'teams'>
export type Agent = Tables<'agents'>
export type AgentAssignment = Tables<'agent_assignments'>
export type AgentSkill = Tables<'agent_skills'>
export type AgentAbsence = Tables<'agent_absences'>
export type FactAgentDaily = Tables<'fact_agent_daily'>
export type FactQueueDaily = Tables<'fact_queue_daily'>
export type KpiDefinition = Tables<'kpi_definitions'>
export type OrgKpiSetting = Tables<'org_kpi_settings'>
export type ImportBatch = Tables<'import_batches'>
export type ImportMappingTemplate = Tables<'import_mapping_templates'>
export type OrgApiKey = Tables<'org_api_keys'>

export type OrgRole = Enums<'org_role'>
export type ActivityChannel = Enums<'activity_channel'>
export type AgentStatus = Enums<'agent_status'>
export type KpiChannel = Enums<'kpi_channel'>
export type KpiUnit = Enums<'kpi_unit'>
export type KpiDirection = Enums<'kpi_direction'>
export type ImportSource = Enums<'import_source'>
export type ImportGrain = Enums<'import_grain'>
