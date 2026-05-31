// Shared types for the connection manager.

export interface Connection {
  id: string
  name: string
  host: string
  port: string
  domain: string
  user: string
  width: number
  height: number
  swapAltMeta: boolean
  /** When true, `password` is persisted in localStorage in plain text. */
  savePassword: boolean
  password?: string
}

/** The subset of connection fields the WASM client needs to dial. */
export type RdpProfile = Pick<
  Connection,
  'host' | 'port' | 'domain' | 'user' | 'width' | 'height' | 'swapAltMeta'
>

export function newConnection(): Connection {
  return {
    id: crypto.randomUUID(),
    name: '',
    host: '',
    port: '3389',
    domain: '',
    user: '',
    width: 1280,
    height: 800,
    swapAltMeta: false,
    savePassword: false,
    password: '',
  }
}
