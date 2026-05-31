import { useEffect, useMemo, useRef, useState } from 'react'
import { newConnection, type Connection, type RdpProfile } from './types'
import {
  deleteConnection,
  loadConnections,
  saveConnections,
  upsertConnection,
} from './storage/connections'
import { RdpSession, type RdpStatusEvent } from './rdp/rdpClient'
import { Sidebar } from './components/Sidebar'
import { Screen } from './components/Screen'
import { ConnectionEditor } from './components/ConnectionEditor'
import { PasswordPrompt } from './components/PasswordPrompt'

function toProfile(c: Connection): RdpProfile {
  return {
    host: c.host,
    port: c.port,
    domain: c.domain,
    user: c.user,
    width: c.width,
    height: c.height,
    swapAltMeta: c.swapAltMeta,
  }
}

export function App() {
  const [connections, setConnections] = useState<Connection[]>(() => loadConnections())
  const [activeId, setActiveId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Connection | null>(null)
  const [passwordFor, setPasswordFor] = useState<Connection | null>(null)
  const [status, setStatus] = useState<RdpStatusEvent>({ status: 'idle', detail: 'Not connected' })

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sessionRef = useRef<RdpSession | null>(null)

  // Create the RDP session once, bound to the persistent canvas.
  useEffect(() => {
    if (!canvasRef.current) return
    const session = new RdpSession(canvasRef.current, setStatus)
    sessionRef.current = session
    return () => {
      session.dispose()
      sessionRef.current = null
    }
  }, [])

  // Persist connections whenever they change.
  useEffect(() => {
    saveConnections(connections)
  }, [connections])

  const activeConnection = useMemo(
    () => connections.find((c) => c.id === activeId) ?? null,
    [connections, activeId],
  )

  const busy = status.status === 'connecting' || status.status === 'connected'

  async function startConnect(conn: Connection, password: string) {
    setActiveId(conn.id)
    setPasswordFor(null)
    try {
      await sessionRef.current?.connect(toProfile(conn), password)
    } catch (err) {
      setStatus({ status: 'error', detail: String(err instanceof Error ? err.message : err) })
    }
  }

  function handleConnect(conn: Connection) {
    if (busy) return
    if (conn.savePassword && conn.password) {
      void startConnect(conn, conn.password)
    } else {
      setPasswordFor(conn)
    }
  }

  function handleDisconnect() {
    sessionRef.current?.disconnect()
  }

  function handleSave(conn: Connection) {
    setConnections((prev) => upsertConnection(prev, conn))
    setEditing(null)
  }

  function handleDelete(conn: Connection) {
    if (!confirm(`Delete connection "${conn.name || conn.host}"?`)) return
    setConnections((prev) => deleteConnection(prev, conn.id))
    if (activeId === conn.id) setActiveId(null)
  }

  return (
    <div className="app">
      <Sidebar
        connections={connections}
        activeId={activeId}
        status={status.status}
        busy={busy}
        onConnect={handleConnect}
        onEdit={(c) => setEditing(c)}
        onDelete={handleDelete}
        onNew={() => setEditing(newConnection())}
      />
      <Screen
        canvasRef={canvasRef}
        connection={activeConnection}
        status={status}
        onDisconnect={handleDisconnect}
        onReconnect={() => activeConnection && handleConnect(activeConnection)}
      />

      {editing && (
        <ConnectionEditor
          initial={editing}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}
      {passwordFor && (
        <PasswordPrompt
          connection={passwordFor}
          onSubmit={(pw) => startConnect(passwordFor, pw)}
          onCancel={() => setPasswordFor(null)}
        />
      )}
    </div>
  )
}
