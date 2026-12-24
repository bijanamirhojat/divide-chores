export const DEFAULT_SYNC_PAST_DAYS = 30
export const DEFAULT_SYNC_FUTURE_DAYS = 180

export function startOfDay(date) {
  const value = new Date(date)
  value.setHours(0, 0, 0, 0)
  return value
}

export function addDays(date, amount) {
  const value = new Date(date)
  value.setDate(value.getDate() + amount)
  return value
}

export function formatOccurrenceInstance(value) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export function readSecret(secretName) {
  if (!secretName) return null
  return process.env[secretName] || null
}
