import { useState } from 'react'
import type { Connection } from '../types'

interface Props {
  initial: Connection
  onSave: (c: Connection) => void
  onCancel: () => void
}

export function ConnectionEditor({ initial, onSave, onCancel }: Props) {
  const [form, setForm] = useState<Connection>(initial)

  function set<K extends keyof Connection>(key: K, value: Connection[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const cleaned: Connection = {
      ...form,
      name: form.name.trim() || form.host.trim(),
      host: form.host.trim(),
      domain: form.domain.trim(),
      user: form.user.trim(),
      port: form.port.trim() || '3389',
      password: form.savePassword ? form.password : '',
    }
    onSave(cleaned)
  }

  return (
    <div className="modal-backdrop" onMouseDown={onCancel}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <h2 className="modal__title">{initial.name ? 'Edit connection' : 'New connection'}</h2>

        <label className="field">
          <span>Name</span>
          <input
            autoFocus
            value={form.name}
            placeholder="My server"
            onChange={(e) => set('name', e.target.value)}
          />
        </label>

        <div className="field-row">
          <label className="field field--grow">
            <span>Host</span>
            <input
              required
              value={form.host}
              placeholder="hostname or IP"
              onChange={(e) => set('host', e.target.value)}
            />
          </label>
          <label className="field field--port">
            <span>Port</span>
            <input type="number" value={form.port} onChange={(e) => set('port', e.target.value)} />
          </label>
        </div>

        <div className="field-row">
          <label className="field field--grow">
            <span>Domain</span>
            <input
              value={form.domain}
              placeholder="(optional)"
              onChange={(e) => set('domain', e.target.value)}
            />
          </label>
          <label className="field field--grow">
            <span>User</span>
            <input value={form.user} onChange={(e) => set('user', e.target.value)} />
          </label>
        </div>

        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={form.password ?? ''}
            onChange={(e) => set('password', e.target.value)}
          />
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={form.savePassword}
            onChange={(e) => set('savePassword', e.target.checked)}
          />
          <span>Remember password</span>
        </label>
        {form.savePassword && (
          <p className="warn">
            ⚠ The password is stored in this browser in plain text. Only enable this on a
            trusted, private machine.
          </p>
        )}

        <div className="field-row">
          <label className="field field--grow">
            <span>Width</span>
            <input
              type="number"
              value={form.width}
              onChange={(e) => set('width', parseInt(e.target.value) || 1280)}
            />
          </label>
          <label className="field field--grow">
            <span>Height</span>
            <input
              type="number"
              value={form.height}
              onChange={(e) => set('height', parseInt(e.target.value) || 800)}
            />
          </label>
        </div>

        <label className="check">
          <input
            type="checkbox"
            checked={form.swapAltMeta}
            onChange={(e) => set('swapAltMeta', e.target.checked)}
          />
          <span>Swap Alt / Meta (useful on macOS)</span>
        </label>

        <div className="modal__actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Save
          </button>
        </div>
      </form>
    </div>
  )
}
