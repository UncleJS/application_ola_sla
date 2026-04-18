export function formatLocalDateTime(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const seconds = String(date.getSeconds()).padStart(2, '0')

  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`
}

export function statusTone(status?: string | null) {
  switch (status) {
    case 'ACTIVE':
    case 'APPROVED':
      return 'border-primary/60 bg-primary/10'
    case 'UNDER_REVIEW':
      return 'border-warning/60 bg-warning/10'
    case 'REJECTED':
    case 'RETIRED':
    case 'SUPERSEDED':
      return 'border-danger/60 bg-danger/10'
    default:
      return 'border-border bg-background-elevated'
  }
}
