import type { Connection } from '../types'
import type { RdpStatus } from '../rdp/rdpClient'

interface Props {
  connections: Connection[]
  activeId: string | null
  status: RdpStatus
  busy: boolean
  onConnect: (c: Connection) => void
  onEdit: (c: Connection) => void
  onDelete: (c: Connection) => void
  onNew: () => void
}

export function Sidebar({
  connections,
  activeId,
  status,
  busy,
  onConnect,
  onEdit,
  onDelete,
  onNew,
}: Props) {
  return (
    <aside className="sidebar">
      <header className="sidebar__head">
        <span className="sidebar__title">Connections</span>
        <button className="btn btn--primary btn--sm" onClick={onNew}>
          + New
        </button>
      </header>

      <ul className="conn-list">
        {connections.length === 0 && (
          <li className="conn-list__empty">
            No saved connections yet.
            <br />
            Click <strong>+ New</strong> to add one.
          </li>
        )}

        {connections.map((c) => {
          const isActive = c.id === activeId
          return (
            <li key={c.id} className={'conn' + (isActive ? ' conn--active' : '')}>
              <button
                className="conn__main"
                onClick={() => onConnect(c)}
                disabled={busy && !isActive}
                title="Connect"
              >
                <span className="conn__name">
                  {isActive && <span className={`dot dot--${status}`} aria-hidden />}
                  {c.name || c.host || '(unnamed)'}
                </span>
                <span className="conn__sub">
                  {c.user ? `${c.user}@` : ''}
                  {c.host}:{c.port}
                </span>
              </button>
              <div className="conn__actions">
                <button className="icon-btn" title="Edit" onClick={() => onEdit(c)}>
                  ✎
                </button>
                <button className="icon-btn" title="Delete" onClick={() => onDelete(c)}>
                  🗑
                </button>
              </div>
            </li>
          )
        })}
      </ul>

      <footer className="sidebar__foot">
        <span className="muted">grdpwasm</span>
      </footer>
    </aside>
  )
}
