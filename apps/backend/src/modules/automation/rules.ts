export const triggers = {
  LEAD_CREATED: { entityType: 'Lead', action: 'CREATE' },
  LEAD_IMPORTED: { entityType: 'Lead', action: 'IMPORT' },
  OPPORTUNITY_CREATED: { entityType: 'Opportunity', action: 'CREATE' },
  OPPORTUNITY_STAGE_OPEN: { entityType: 'Opportunity', action: 'STAGE_OPEN' }
} as const;
export type Trigger = keyof typeof triggers;
export const maxAttempts = 3;
export function matches(value: number, minimum: number, eligible: boolean) {
  return eligible && value >= minimum;
}
export function retryDelay(attempt: number) { return Math.min(60_000, 5_000 * 2 ** Math.max(0, attempt - 1)); }
