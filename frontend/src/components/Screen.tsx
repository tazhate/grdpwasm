import type { RefObject } from 'react'
import type { Connection } from '../types'
import type { RdpStatusEvent } from '../rdp/rdpClient'

interface Props {
  canvasRef: RefObject<HTMLCanvasElement>
  connection: Connection | null
  status: RdpStatusEvent
  onDisconnect: () => void
  onReconnect: () => void
}

export function Screen({ canvasRef, connection, status, onDisconnect, onReconnect }: Props) {
  const connected = status.status === 'connected'
  const connecting = status.status === 'connecting' || status.status === 'loading'

  return (
    <main className="screen">
      <div className="toolbar">
        <span className={`dot dot--${status.status}`} aria-hidden />
        <span className="toolbar__title">
          {connection ? connection.name || connection.host : 'No connection selected'}
        </span>
        <span className="toolbar__status">{status.detail ?? status.status}</span>
        <span className="spacer" />
        {connected || connecting ? (
          <button className="btn btn--danger" onClick={onDisconnect}>
            Disconnect
          </button>
        ) : (
          <button className="btn btn--primary" onClick={onReconnect} disabled={!connection}>
            Connect
          </button>
        )}
      </div>

      <div className="canvas-wrap">
        {/* The id is required: the Go/WASM client looks it up by getElementById. */}
        <canvas id="rdpCanvas" ref={canvasRef} tabIndex={0} />
        {!connected && (
          <div className="canvas-overlay">
            {connection
              ? connecting
                ? 'Connecting…'
                : 'Press Connect to start the session'
              : 'Select or create a connection on the left'}
          </div>
        )}
      </div>
    </main>
  )
}
