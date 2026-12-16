import { z } from 'zod'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ')
const code = z.string().trim().min(1).max(64)
const nonnegInt = z.number().int().nonnegative()
const nonnegNumber = z.number().nonnegative()

const optionalName = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((value) => (value ? value : undefined))

export const agentDailyRowSchema = z.object({
  employee_code: code,
  full_name: optionalName,
  skill_code: code,
  date: isoDate,
  handled_count: nonnegInt.optional(),
  talk_time_sec: nonnegInt.optional(),
  hold_time_sec: nonnegInt.optional(),
  acw_time_sec: nonnegInt.optional(),
  logged_time_sec: nonnegInt.optional(),
  available_time_sec: nonnegInt.optional(),
  aux_time_sec: nonnegInt.optional(),
  transfers_count: nonnegInt.optional(),
  fcr_count: nonnegInt.optional(),
  csat_score_sum: nonnegNumber.optional(),
  csat_responses_count: nonnegInt.optional(),
  qa_score_sum: nonnegNumber.optional(),
  qa_eval_count: nonnegInt.optional(),
  custom_metrics: z.record(z.unknown()).optional(),
})

export const queueDailyRowSchema = z.object({
  skill_code: code,
  date: isoDate,
  offered_count: nonnegInt.optional(),
  handled_count: nonnegInt.optional(),
  abandoned_count: nonnegInt.optional(),
  sla_answered_count: nonnegInt.optional(),
  sla_threshold_sec: nonnegInt.optional(),
  wait_time_total_sec: nonnegInt.optional(),
  backlog_count: nonnegInt.optional(),
  reopened_count: nonnegInt.optional(),
  custom_metrics: z.record(z.unknown()).optional(),
})

export const ingestPayloadSchema = z.discriminatedUnion('grain', [
  z.object({
    grain: z.literal('agent_daily'),
    deduplicate_state_times: z.boolean().optional().default(true),
    rows: z.array(agentDailyRowSchema).min(1).max(5000),
  }),
  z.object({
    grain: z.literal('queue_daily'),
    deduplicate_state_times: z.boolean().optional(),
    rows: z.array(queueDailyRowSchema).min(1).max(5000),
  }),
])

export type IngestPayload = z.infer<typeof ingestPayloadSchema>
