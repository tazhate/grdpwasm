// Connection persistence — localStorage only. No data ever leaves the browser
// except the credentials sent to the proxy at connect time.
//
// Passwords are stored in plain text and only when the user explicitly ticks
// "remember password". This is a deliberate, documented trade-off for trusted
// machines; see the warning shown next to the checkbox in ConnectionEditor.

import type { Connection } from '../types'

const STORAGE_KEY = 'grdp.connections.v1'

export function loadConnections(): Connection[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as Connection[]
  } catch (err) {
    console.warn('failed to read saved connections:', err)
    return []
  }
}

export function saveConnections(connections: Connection[]): void {
  try {
    // Never persist a password the user didn't ask us to remember.
    const sanitized = connections.map((c) =>
      c.savePassword ? c : { ...c, password: '' },
    )
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized))
  } catch (err) {
    console.warn('failed to save connections:', err)
  }
}

export function upsertConnection(list: Connection[], conn: Connection): Connection[] {
  const idx = list.findIndex((c) => c.id === conn.id)
  if (idx === -1) return [...list, conn]
  const next = list.slice()
  next[idx] = conn
  return next
}

export function deleteConnection(list: Connection[], id: string): Connection[] {
  return list.filter((c) => c.id !== id)
}
