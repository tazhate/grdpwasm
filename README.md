# grdpwasm

A web-based RDP client built with Go WebAssembly and [grdp](https://github.com/nakagami/grdp).
Connect to a Windows Remote Desktop server directly from your browser — no plugins required.

## Architecture

```
Browser (WASM) ──WebSocket──► proxy (Go) ──TCP──► RDP Server
```

Because browsers cannot open raw TCP sockets, a lightweight Go proxy server bridges
WebSocket connections from the browser to the RDP server's TCP port.

## Requirements

- Go 1.24 or later
- Node.js 18 or later + npm (to build the React front-end)
- A reachable RDP server (Windows or any RDP-compatible host)

## Build

```bash
git clone https://github.com/nakagami/grdpwasm.git
cd grdpwasm
make all
```

`make all` produces:

| Output | Description |
|---|---|
| `static/main.wasm` | Go WASM binary (runs in the browser) |
| `static/wasm_exec.js` | Go runtime JS support file |
| `static/index.html` + `static/assets/` | React front-end, built from `frontend/` |
| `proxy/proxy` | WebSocket-to-TCP proxy + static file server |

> The front-end is a React + TypeScript app under `frontend/`. `make all` runs
> `npm install` and `vite build` for you; the bundle is emitted into `static/`
> (it is a build artifact, not committed — same as `main.wasm`).

## Run

```bash
make serve
# or equivalently:
./proxy/proxy -listen :8080 -static static
```

Then open **http://localhost:8080** in your browser.

### Proxy options

| Flag | Default | Description |
|---|---|---|
| `-listen` | `:8080` | Address and port to listen on |
| `-static` | `static` | Directory to serve static files from |

## Usage

1. Open `http://localhost:8080` in a browser.
2. Click **+ New** in the sidebar and fill in the connection:
   - **Name** — a label for the saved connection
   - **Host** — hostname or IP address of the RDP server
   - **Port** — RDP port (default `3389`)
   - **Domain** — Windows domain (leave blank for local accounts)
   - **User** — username
   - **Password** — password (optionally remembered, see below)
   - **Width / Height** — initial desktop resolution
   - **Swap Alt/Meta** — useful on macOS keyboards
3. Click **Save**. The connection is stored in the browser (`localStorage`) and
   appears in the sidebar.
4. Click a saved connection to connect. If the password is not remembered, you
   are prompted for it.
5. The remote desktop appears in the canvas. Click the canvas to capture keyboard focus.
6. Click **Disconnect** to end the session.

### Saved connections & passwords

Connections are stored only in your browser's `localStorage` — nothing is sent
anywhere except the credentials passed to the proxy at connect time. Passwords
are **not** saved by default; tick **Remember password** to persist one, in
which case it is stored in plain text. Only enable that on a trusted machine.

## Keyboard & Mouse

All standard keyboard input is forwarded to the remote desktop via RDP scan codes.
Mouse move, button clicks, and scroll wheel are fully supported.

> **Note:** The browser tab must have focus for keyboard events to be forwarded.
> Click inside the canvas area if keys stop responding.

## Audio

Remote audio is streamed via RDPSND and played through the browser's Web Audio API
(PCM 44100 Hz, stereo, 16-bit signed little-endian).

## Security notes

- The proxy accepts connections from any origin. Run it only on a trusted network
  or add authentication before exposing it to the internet.
- Credentials are transmitted from the browser to the proxy over WebSocket.
  Use HTTPS/WSS (put the proxy behind a TLS-terminating reverse proxy such as
  nginx or Caddy) when accessing it over an untrusted network.

## Development

```
make wasm       # rebuild only the WASM binary
make proxy      # rebuild only the proxy server
make wasm_exec  # refresh wasm_exec.js from the local Go toolchain
make frontend   # build only the React front-end into static/
make clean      # remove all build artifacts
```

### Front-end (React)

The UI lives in `frontend/` (Vite + React + TypeScript). For a fast edit loop
with hot-reload, run the Go proxy and the Vite dev server side by side:

```bash
make serve                       # Go proxy on :8080 (serves WASM + /ws)
cd frontend && npm run dev       # Vite dev server on :5173
```

Open `http://localhost:5173`; Vite proxies `/main.wasm`, `/wasm_exec.js` and the
`/ws` WebSocket to the Go proxy on `:8080`. The browser-side glue that bridges
the WASM client to the canvas (audio, H.264, cursor, clipboard, input) lives in
`frontend/src/rdp/rdpClient.ts`.

## License

GPLv3 — see [grdp LICENSE](https://github.com/nakagami/grdp/blob/master/LICENSE).
