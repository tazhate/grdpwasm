import { useState } from 'react'
import type { Connection } from '../types'

interface Props {
  connection: Connection
  onSubmit: (password: string) => void
  onCancel: () => void
}

export function PasswordPrompt({ connection, onSubmit, onCancel }: Props) {
  const [password, setPassword] = useState('')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    onSubmit(password)
  }

  return (
    <div className="modal-backdrop" onMouseDown={onCancel}>
      <form
        className="modal modal--sm"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <h2 className="modal__title">Connect to {connection.name || connection.host}</h2>
        <label className="field">
          <span>
            Password for {connection.user || 'user'}
            {connection.domain ? ` @ ${connection.domain}` : ''}
          </span>
          <input
            autoFocus
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="modal__actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Connect
          </button>
        </div>
      </form>
    </div>
  )
}
