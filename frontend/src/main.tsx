import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

// NOTE: no <StrictMode>. The Go/WASM runtime can only be go.run() once per page
// and registers global callbacks; StrictMode's double-mount in dev would try to
// boot it twice. The runtime loader is a singleton regardless (see ensureRuntime).
const root = document.getElementById('root')
if (!root) throw new Error('#root not found')
createRoot(root).render(<App />)
