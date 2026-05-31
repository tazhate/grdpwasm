// Framework-agnostic bridge between the React UI and the Go/WASM RDP client.
//
// The heavy lifting (the RDP protocol, bitmap decoding) happens inside
// main.wasm. This module ports the browser-side glue from the project's
// original static/index.html — Web Audio PCM scheduling, WebCodecs H.264
// decoding, server-side cursor rasterisation, clipboard sync and input
// forwarding — and wires it to a single <canvas id="rdpCanvas"> element.
//
// Keeping this logic outside React (plain DOM + window globals) is deliberate:
// the Go runtime calls these callbacks by name on `window` (js.Global()), and
// the code below is battle-tested against real RDP servers. React only decides
// *when* to connect/disconnect and renders the connection manager around it.

import type { RdpProfile } from '../types'

interface GoRuntime {
  run: (instance: WebAssembly.Instance) => void
  importObject: WebAssembly.Imports
}

declare global {
  interface Window {
    Go: new () => GoRuntime
    // Exposed by main.wasm after go.run():
    rdpConnect?: (
      proxyWsURL: string, host: string, port: string, domain: string,
      user: string, password: string, width: number, height: number,
      swapAltMeta: boolean,
    ) => void
    rdpDisconnect?: () => void
    rdpMouseMove?: (x: number, y: number) => void
    rdpMouseDown?: (btn: number, x: number, y: number) => void
    rdpMouseUp?: (btn: number, x: number, y: number) => void
    rdpMouseWheel?: (delta: number) => void
    rdpKeyDown?: (code: string) => void
    rdpKeyUp?: (code: string) => void
    rdpClipboardChanged?: (text: string) => void
    // Implemented in this module, called from Go:
    rdpOnReady?: () => void
    rdpOnError?: (msg: string) => void
    rdpOnClose?: () => void
    rdpOnClipboard?: (text: string) => void
    rdpAudioPlay?: (sampleRate: number, channels: number, bitsPerSample: number, data: Uint8Array) => void
    rdpOnH264?: (destX: number, destY: number, w: number, h: number, isKey: boolean, data: Uint8Array) => void
    rdpOnPointerHide?: () => void
    rdpOnPointerCached?: (idx: number) => void
    rdpOnPointerUpdate?: (
      idx: number, xorBpp: number, hotX: number, hotY: number,
      w: number, h: number, andMask: Uint8Array, xorData: Uint8Array,
    ) => void
  }
}

export type RdpStatus = 'loading' | 'idle' | 'connecting' | 'connected' | 'error' | 'closed'

export interface RdpStatusEvent {
  status: RdpStatus
  detail?: string
}

const AUDIO_LOOKAHEAD = 0.15 // 150 ms look-ahead to absorb WASM jitter
const AUDIO_MAX_QUEUE = 2.0 // reset schedule if >2 s ahead (prevents runaway)

// ── Go WASM runtime bootstrap (singleton) ───────────────────────────────────
// wasm_exec.js and main.wasm are served at the site root by the Go proxy
// (`proxy -static static`). In `vite dev` they are forwarded to the running
// proxy via the dev-server proxy config (see vite.config.ts).
let runtimePromise: Promise<void> | null = null

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector('script[data-grdp="wasm-exec"]')) {
      resolve()
      return
    }
    const el = document.createElement('script')
    el.src = src
    el.dataset.grdp = 'wasm-exec'
    el.onload = () => resolve()
    el.onerror = () => reject(new Error(`failed to load ${src}`))
    document.head.appendChild(el)
  })
}

export function ensureRuntime(): Promise<void> {
  if (runtimePromise) return runtimePromise
  runtimePromise = (async () => {
    await loadScript('/wasm_exec.js')
    if (typeof window.Go !== 'function') {
      throw new Error('Go runtime (wasm_exec.js) did not initialise')
    }
    const go = new window.Go()
    const result = await WebAssembly.instantiateStreaming(fetch('/main.wasm'), go.importObject)
    go.run(result.instance)
    // go.run returns immediately (main blocks on select{}); wait for the WASM
    // module to publish its entry point before anyone calls connect().
    const deadline = Date.now() + 10_000
    while (typeof window.rdpConnect !== 'function') {
      if (Date.now() > deadline) throw new Error('WASM client did not register rdpConnect')
      await new Promise((r) => setTimeout(r, 20))
    }
  })().catch((err) => {
    runtimePromise = null // allow retry on failure
    throw err
  })
  return runtimePromise
}

// ── Session ─────────────────────────────────────────────────────────────────
// One RdpSession drives one canvas. The Go runtime addresses our callbacks by
// global name, so we (re)point the window.rdpOn* globals at the active session.
let active: RdpSession | null = null

export class RdpSession {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx2d: CanvasRenderingContext2D
  private readonly onStatus: (e: RdpStatusEvent) => void

  connected = false

  // Web Audio
  private audioCtx: AudioContext | null = null
  private audioNextAt = 0

  // WebCodecs H.264
  private h264Dec: VideoDecoder | null = null
  private h264Timestamp = 0
  private readonly h264FramePos = new Map<number, { x: number; y: number }>()

  // Server-side mouse pointer cache (idx → CSS cursor value)
  private readonly pointerCache = new Map<number, string>()

  // Clipboard sync handshake
  private clipboardSyncPromise: Promise<void> = Promise.resolve()

  private disposed = false

  constructor(canvas: HTMLCanvasElement, onStatus: (e: RdpStatusEvent) => void) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas context unavailable')
    this.ctx2d = ctx
    this.onStatus = onStatus
    this.attachInput()
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────
  async connect(profile: RdpProfile, password: string): Promise<void> {
    this.onStatus({ status: 'loading', detail: 'Loading WASM…' })
    await ensureRuntime()
    active = this
    this.registerCallbacks()

    const width = profile.width || 1280
    const height = profile.height || 800

    // (Re)create the H.264 decoder sized for this session.
    this.closeH264()
    this.h264Dec = this.createH264Decoder(width, height)
    this.h264Timestamp = 0
    this.h264FramePos.clear()

    // Reset cursor state for the new session.
    this.pointerCache.clear()
    this.canvas.style.cursor = 'default'

    // Create AudioContext here, while a user gesture is active, so the browser
    // starts it in 'running' state (no autoplay suspension).
    this.closeAudio()
    this.audioCtx = new AudioContext({ latencyHint: 'playback' })
    this.audioNextAt = 0

    this.onStatus({
      status: 'connecting',
      detail: this.h264Dec ? 'Connecting… (WebCodecs H.264)' : 'Connecting… (WebCodecs unavailable)',
    })

    window.rdpConnect?.(
      this.proxyURL(),
      profile.host,
      profile.port,
      profile.domain,
      profile.user,
      password,
      width,
      height,
      profile.swapAltMeta,
    )
  }

  disconnect(): void {
    if (window.rdpDisconnect) window.rdpDisconnect()
    this.setDisconnected('Disconnected')
  }

  dispose(): void {
    this.disposed = true
    if (this.connected && window.rdpDisconnect) {
      try {
        window.rdpDisconnect()
      } catch {
        /* ignore */
      }
    }
    this.detachInput()
    this.closeAudio()
    this.closeH264()
    if (active === this) active = null
  }

  // ── Go → JS callbacks (registered on window) ────────────────────────────────
  private registerCallbacks(): void {
    window.rdpOnReady = () => active?.handleReady()
    window.rdpOnError = (msg) => active?.handleError(msg)
    window.rdpOnClose = () => active?.handleClose()
    window.rdpOnClipboard = (text) => active?.handleClipboard(text)
    window.rdpAudioPlay = (sr, ch, bps, data) => active?.audioPlay(sr, ch, bps, data)
    window.rdpOnH264 = (x, y, w, h, key, data) => active?.onH264(x, y, w, h, key, data)
    window.rdpOnPointerHide = () => active?.pointerHide()
    window.rdpOnPointerCached = (idx) => active?.pointerCached(idx)
    window.rdpOnPointerUpdate = (idx, bpp, hx, hy, w, h, andMask, xorData) =>
      active?.pointerUpdate(idx, bpp, hx, hy, w, h, andMask, xorData)
  }

  private handleReady(): void {
    this.connected = true
    this.canvas.focus()
    this.onStatus({
      status: 'connected',
      detail: this.h264Dec ? 'Connected (WebCodecs H.264)' : 'Connected',
    })
  }

  private handleError(msg: string): void {
    this.setDisconnected(`Error: ${msg}`, 'error')
  }

  private handleClose(): void {
    this.setDisconnected('Closed', 'closed')
  }

  // Server → client: write text to the browser clipboard (text only).
  private handleClipboard(text: string): void {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch((err) => {
        console.warn('clipboard write failed:', err)
      })
    }
  }

  private setDisconnected(detail: string, status: RdpStatus = 'idle'): void {
    this.connected = false
    this.closeAudio()
    this.closeH264()
    this.h264FramePos.clear()
    if (!this.disposed) this.onStatus({ status, detail })
  }

  private proxyURL(): string {
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host
  }

  // ── Web Audio PCM scheduler ─────────────────────────────────────────────────
  private closeAudio(): void {
    if (this.audioCtx) {
      try {
        this.audioCtx.close()
      } catch {
        /* ignore */
      }
      this.audioCtx = null
      this.audioNextAt = 0
    }
  }

  private audioPlay(sampleRate: number, channels: number, bitsPerSample: number, data: Uint8Array): void {
    const ctx = this.audioCtx
    if (!ctx || ctx.state === 'closed') return

    const bytesPerSample = bitsPerSample >> 3
    const numSamples = data.byteLength / (channels * bytesPerSample)
    if (numSamples === 0) return

    // AudioBuffer at the server's sample rate; Web Audio resamples to the
    // context rate automatically, so we never recreate the context on format
    // change.
    const audioBuf = ctx.createBuffer(channels, numSamples, sampleRate)

    if (bitsPerSample === 16) {
      const int16 = new Int16Array(data.buffer, data.byteOffset, data.byteLength >> 1)
      for (let ch = 0; ch < channels; ch++) {
        const out = audioBuf.getChannelData(ch)
        for (let i = 0; i < numSamples; i++) {
          out[i] = int16[i * channels + ch] / 32768.0
        }
      }
    } else if (bitsPerSample === 8) {
      for (let ch = 0; ch < channels; ch++) {
        const out = audioBuf.getChannelData(ch)
        for (let i = 0; i < numSamples; i++) {
          out[i] = (data[i * channels + ch] - 128) / 128.0
        }
      }
    }

    const src = ctx.createBufferSource()
    src.buffer = audioBuf
    src.connect(ctx.destination)

    const now = ctx.currentTime
    if (this.audioNextAt < now + AUDIO_LOOKAHEAD) this.audioNextAt = now + AUDIO_LOOKAHEAD
    if (this.audioNextAt > now + AUDIO_MAX_QUEUE) this.audioNextAt = now + AUDIO_LOOKAHEAD

    src.start(this.audioNextAt)
    this.audioNextAt += audioBuf.duration
  }

  // ── WebCodecs H.264 decoder ─────────────────────────────────────────────────
  private static h264Supported(): boolean {
    return typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined'
  }

  private createH264Decoder(width: number, height: number): VideoDecoder | null {
    if (!RdpSession.h264Supported()) return null
    const decoder = new VideoDecoder({
      output: (frame) => {
        const pos = this.h264FramePos.get(frame.timestamp)
        this.h264FramePos.delete(frame.timestamp)
        const x = pos ? pos.x : 0
        const y = pos ? pos.y : 0
        this.ctx2d.drawImage(frame, x, y)
        frame.close()
      },
      error: (e) => {
        console.warn('WebCodecs H.264 decoder error:', e)
      },
    })
    decoder.configure({
      codec: 'avc1.42E01E', // H.264 Baseline (covers AVC420/444 from RDP)
      codedWidth: width,
      codedHeight: height,
      optimizeForLatency: true,
    })
    return decoder
  }

  private onH264(destX: number, destY: number, _w: number, _h: number, isKey: boolean, data: Uint8Array): void {
    const dec = this.h264Dec
    if (!dec || dec.state === 'closed') return
    this.h264Timestamp += 1000 // 1 ms apart (decoder uses μs)
    this.h264FramePos.set(this.h264Timestamp, { x: destX, y: destY })
    try {
      dec.decode(
        new EncodedVideoChunk({
          type: isKey ? 'key' : 'delta',
          timestamp: this.h264Timestamp,
          data,
        }),
      )
    } catch (e) {
      console.warn('rdpOnH264 decode error:', e)
    }
  }

  private closeH264(): void {
    if (this.h264Dec) {
      try {
        this.h264Dec.close()
      } catch {
        /* ignore */
      }
      this.h264Dec = null
    }
  }

  // ── Server-side mouse pointer ───────────────────────────────────────────────
  private pointerHide(): void {
    this.canvas.style.cursor = 'none'
  }

  private pointerCached(idx: number): void {
    const css = this.pointerCache.get(idx)
    if (css) this.canvas.style.cursor = css
  }

  private pointerUpdate(
    idx: number, xorBpp: number, hotX: number, hotY: number,
    w: number, h: number, andMask: Uint8Array, xorData: Uint8Array,
  ): void {
    const css = buildCursorCss(xorBpp, hotX, hotY, w, h, andMask, xorData)
    if (!css) return
    this.pointerCache.set(idx, css)
    this.canvas.style.cursor = css
  }

  // ── Input forwarding ────────────────────────────────────────────────────────
  private readonly onMouseMove = (e: MouseEvent) => {
    if (!this.connected) return
    const r = this.canvas.getBoundingClientRect()
    window.rdpMouseMove?.(Math.floor(e.clientX - r.left), Math.floor(e.clientY - r.top))
  }

  private readonly onMouseDown = (e: MouseEvent) => {
    if (!this.connected) return
    e.preventDefault()
    this.canvas.focus()
    const r = this.canvas.getBoundingClientRect()
    window.rdpMouseDown?.(e.button, Math.floor(e.clientX - r.left), Math.floor(e.clientY - r.top))
  }

  private readonly onMouseUp = (e: MouseEvent) => {
    if (!this.connected) return
    e.preventDefault()
    const r = this.canvas.getBoundingClientRect()
    window.rdpMouseUp?.(e.button, Math.floor(e.clientX - r.left), Math.floor(e.clientY - r.top))
  }

  private readonly onWheel = (e: WheelEvent) => {
    if (!this.connected) return
    e.preventDefault()
    // Normalise browser deltaY to notch count (1.0 = one physical notch).
    // grdp's MouseWheel(delta) expects notch units; browser deltaY is positive
    // scrolling down while RDP wheel is positive for up.
    let delta: number
    if (e.deltaMode === 1) {
      delta = -e.deltaY / 3 // DOM_DELTA_LINE: ~3 lines per notch
    } else if (e.deltaMode === 2) {
      delta = -e.deltaY // DOM_DELTA_PAGE
    } else {
      delta = -e.deltaY / 100 // DOM_DELTA_PIXEL: ~100 px per notch
    }
    window.rdpMouseWheel?.(delta)
  }

  private readonly onContextMenu = (e: Event) => e.preventDefault()

  private readonly onPointerDown = () => this.syncClipboard()

  private readonly onPaste = (e: ClipboardEvent) => {
    if (!this.connected) return
    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : ''
    if (text) window.rdpClipboardChanged?.(text)
  }

  private readonly onKeyDown = async (e: KeyboardEvent) => {
    if (!this.connected) return
    e.preventDefault()
    await this.clipboardSyncPromise
    window.rdpKeyDown?.(e.code)
  }

  private readonly onKeyUp = (e: KeyboardEvent) => {
    if (!this.connected) return
    e.preventDefault()
    window.rdpKeyUp?.(e.code)
  }

  private syncClipboard(): void {
    if (!this.connected || !navigator.clipboard?.readText) return
    // pointerdown is a user gesture; Chrome prompts for clipboard-read
    // permission on first use and reads silently thereafter.
    this.clipboardSyncPromise = navigator.clipboard
      .readText()
      .then((text) => {
        if (text) window.rdpClipboardChanged?.(text)
      })
      .catch(() => {})
  }

  private attachInput(): void {
    const c = this.canvas
    c.addEventListener('mousemove', this.onMouseMove)
    c.addEventListener('mousedown', this.onMouseDown)
    c.addEventListener('mouseup', this.onMouseUp)
    c.addEventListener('wheel', this.onWheel, { passive: false })
    c.addEventListener('contextmenu', this.onContextMenu)
    c.addEventListener('pointerdown', this.onPointerDown)
    c.addEventListener('keydown', this.onKeyDown)
    c.addEventListener('keyup', this.onKeyUp)
    document.addEventListener('paste', this.onPaste)
  }

  private detachInput(): void {
    const c = this.canvas
    c.removeEventListener('mousemove', this.onMouseMove)
    c.removeEventListener('mousedown', this.onMouseDown)
    c.removeEventListener('mouseup', this.onMouseUp)
    c.removeEventListener('wheel', this.onWheel)
    c.removeEventListener('contextmenu', this.onContextMenu)
    c.removeEventListener('pointerdown', this.onPointerDown)
    c.removeEventListener('keydown', this.onKeyDown)
    c.removeEventListener('keyup', this.onKeyUp)
    document.removeEventListener('paste', this.onPaste)
  }
}

// buildCursorCss rasterises an MS-RDPBCGR pointer (§2.2.9.1.1.4.4) into a CSS
// `url(...) hotX hotY, default` cursor value. AND/XOR mask data arrives
// top-down (grdp flips it server-side).
function buildCursorCss(
  xorBpp: number, hotX: number, hotY: number, w: number, h: number,
  andMask: Uint8Array, xorData: Uint8Array,
): string | null {
  if (w <= 0 || h <= 0) return null
  const off: HTMLCanvasElement | OffscreenCanvas =
    'OffscreenCanvas' in window
      ? new OffscreenCanvas(w, h)
      : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const octx = off.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
  if (!octx) return null
  const img = octx.createImageData(w, h)
  const px = img.data

  // AND mask: 1bpp, padded to 2-byte stride per scanline.
  const andStride = ((w + 15) >> 4) << 1
  const andBit = (x: number, y: number): number => {
    const o = y * andStride + (x >> 3)
    if (o >= andMask.length) return 1 // missing → transparent
    return (andMask[o] >> (7 - (x & 7))) & 1
  }

  if (xorBpp === 1) {
    // Monochrome: XOR mask is 1bpp, same stride rules as AND.
    const xorStride = andStride
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = andBit(x, y)
        const xo = xorStride * y + (x >> 3)
        const xb = xo < xorData.length ? (xorData[xo] >> (7 - (x & 7))) & 1 : 0
        const o = (y * w + x) << 2
        // (AND, XOR): 00 black, 01 white, 10 transparent, 11 invert→black.
        if (a === 0 && xb === 0) { px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 255 }
        else if (a === 0 && xb === 1) { px[o] = 255; px[o + 1] = 255; px[o + 2] = 255; px[o + 3] = 255 }
        else if (a === 1 && xb === 0) { px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 0 }
        else { px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 255 }
      }
    }
  } else if (xorBpp === 32) {
    // BGRA32, alpha takes precedence over AND mask (modern Windows path).
    const stride = w * 4
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = y * stride + x * 4
        const o = (y * w + x) << 2
        if (s + 3 >= xorData.length) {
          px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 0
          continue
        }
        const b = xorData[s], g = xorData[s + 1], r = xorData[s + 2], a = xorData[s + 3]
        if (a !== 0) {
          px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a
        } else if (andBit(x, y) === 0) {
          // AND=0 with alpha=0 means opaque-color-but-no-alpha-channel
          // (some servers leave alpha as 0); fall back to AND mask.
          px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255
        } else {
          px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 0
        }
      }
    }
  } else if (xorBpp === 24) {
    // BGR24, AND mask provides transparency. Stride padded to 2 bytes per
    // grdp's flip (matches xorStride = ((w*24 + 15)/16)*2 = w*3 padded).
    const stride = ((w * 3 + 1) >> 1) << 1
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = y * stride + x * 3
        const o = (y * w + x) << 2
        if (s + 2 >= xorData.length) {
          px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 0
          continue
        }
        if (andBit(x, y) === 0) {
          px[o] = xorData[s + 2]; px[o + 1] = xorData[s + 1]; px[o + 2] = xorData[s]; px[o + 3] = 255
        } else {
          px[o] = 0; px[o + 1] = 0; px[o + 2] = 0; px[o + 3] = 0
        }
      }
    }
  } else {
    // Unsupported depth (15/16bpp etc.): leave transparent so the cursor hides
    // rather than rendering garbage.
    console.warn('Unsupported cursor xorBpp:', xorBpp)
  }

  octx.putImageData(img, 0, 0)
  // OffscreenCanvas doesn't expose toDataURL; copy through a regular canvas.
  let dataUrl: string
  if (off instanceof HTMLCanvasElement) {
    dataUrl = off.toDataURL('image/png')
  } else {
    const tmp = document.createElement('canvas')
    tmp.width = w
    tmp.height = h
    tmp.getContext('2d')!.drawImage(off, 0, 0)
    dataUrl = tmp.toDataURL('image/png')
  }
  // Clamp hotspot to bitmap bounds — some servers ship out-of-range values.
  const hx = Math.max(0, Math.min(w - 1, hotX | 0))
  const hy = Math.max(0, Math.min(h - 1, hotY | 0))
  return `url("${dataUrl}") ${hx} ${hy}, default`
}
