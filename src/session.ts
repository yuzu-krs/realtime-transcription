import type { Transcript } from './captions'

export type Phase = '停止中' | '接続中' | '聞き取り中' | '確定中' | '接続できません'

type Events = {
  phase: (value: Phase) => void
  transcript: (data: Transcript, final: boolean) => void
  closed: (error?: string) => void
  login: (retry: boolean) => void
}

const connectionError = '通信が切れました。接続を確認して、もう一度開始してください。'
const micError = 'マイクを利用できません。端末の設定を確認してください。'

export class Session {
  private abort = new AbortController()
  private stream?: MediaStream
  private audio?: AudioContext
  private node?: AudioWorkletNode
  private socket?: WebSocket
  private lock?: WakeLockSentinel
  private timer?: number
  private sequence = 0
  private phase: Phase = '接続中'

  constructor(private events: Events) {}

  private async wake() {
    try {
      const lock = await navigator.wakeLock?.request('screen')
      if (!this.abort.signal.aborted && this.phase === '聞き取り中') this.lock = lock
      else await lock?.release()
    } catch { /* Optional on older browsers and low battery. */ }
  }

  private async token(password?: string): Promise<string | undefined> {
    const response = await fetch('/api/speech-token', {
      method: 'POST',
      signal: this.abort.signal,
      headers: {
        'X-Captions': '1',
        ...(password && { 'X-Family-Password': encodeURIComponent(password) }),
      },
    })
    if (response.status === 401) {
      this.close()
      this.events.login(!!password)
      return
    }
    if (response.status === 503) throw new Error('音声認識の設定が必要です。手入力で筆談できます。')
    if (response.status === 429) throw new Error('しばらく待ってから、もう一度開始してください。')
    if (!response.ok) throw new Error('音声認識の認証に失敗しました。')
    const data = await response.json()
    if (!data.key_value) throw new Error(connectionError)
    return data.key_value
  }

  async start(password?: string) {
    const signal = this.abort.signal
    this.events.phase(this.phase)
    this.timer = window.setTimeout(() => this.close('接続がタイムアウトしました。'), 30000)
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('マイクを使うには HTTPS で開いてください。')
      const jwt = await this.token(password)
      if (!jwt || signal.aborted) return
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
      if (signal.aborted) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      this.stream = stream
      stream.getAudioTracks()[0].onended = () => this.close(micError)
      const audio = this.audio = new AudioContext({ sampleRate: 16000 })
      await audio.resume()
      await audio.audioWorklet.addModule('/pcm.js')
      if (signal.aborted) return
      if (audio.sampleRate !== 16000) throw new Error(micError)
      const node = this.node = new AudioWorkletNode(audio, 'microphone', { channelCount: 1, channelCountMode: 'explicit' })
      node.onprocessorerror = () => this.close(micError)
      node.port.onmessage = event => this.send(event.data)
      const socket = this.socket = new WebSocket('wss://global.rt.speechmatics.com/v2?jwt=' + encodeURIComponent(jwt))
      socket.onopen = () => {
        if (signal.aborted) return
        socket.send(JSON.stringify({
          message: 'StartRecognition',
          audio_format: { type: 'raw', encoding: 'pcm_s16le', sample_rate: audio.sampleRate },
          transcription_config: {
            language: 'ja', model: 'enhanced', enable_partials: true,
            diarization: 'speaker',
            max_delay: 2, max_delay_mode: 'flexible',
          },
        }))
      }
      socket.onmessage = event => {
        if (signal.aborted) return
        try {
          const data = JSON.parse(event.data)
          const { message } = data
          switch (message) {
            case 'RecognitionStarted':
              if (this.phase !== '接続中') return
              clearTimeout(this.timer)
              this.phase = '聞き取り中'
              this.events.phase(this.phase)
              audio.createMediaStreamSource(stream).connect(node).connect(audio.destination)
              void this.wake()
              document.addEventListener('visibilitychange', () => {
                if (!document.hidden && this.phase === '聞き取り中' && this.lock?.released !== false) void this.wake()
              }, { signal })
              break
            case 'AddPartialTranscript':
            case 'AddTranscript':
              this.events.transcript(data, message === 'AddTranscript')
              break
            case 'EndOfTranscript':
              this.close()
              break
            case 'Error':
              this.close('音声認識に失敗しました。利用枠や接続を確認してください。')
          }
        } catch { this.close(connectionError) }
      }
      socket.onerror = socket.onclose = () => this.close(connectionError)
      window.addEventListener('offline', () => this.close(connectionError), { signal })
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof DOMException && error.name === 'NotAllowedError')
        this.close('マイクの使用が許可されていません。ブラウザの設定で許可してください。')
      else if (error instanceof DOMException) this.close(micError)
      else this.close(error instanceof Error && error.constructor === Error ? error.message : connectionError)
    }
  }

  private send(chunk: ArrayBuffer | null) {
    if (this.abort.signal.aborted) return
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 320000) {
      this.close(connectionError)
      return
    }
    if (chunk) {
      socket.send(chunk)
      this.sequence++
    } else {
      socket.send(JSON.stringify({ message: 'EndOfStream', last_seq_no: this.sequence }))
      this.releaseAudio()
    }
  }

  stop() {
    if (this.phase !== '聞き取り中') return this.close()
    this.phase = '確定中'
    this.events.phase(this.phase)
    this.node?.port.postMessage('flush')
    this.stream?.getTracks().forEach(track => track.stop())
    this.timer = window.setTimeout(() => this.close('最後の字幕を確定できませんでした。'), 10000)
  }

  private releaseAudio() {
    this.node?.port.close()
    this.node?.disconnect()
    void this.audio?.close()
    this.audio = undefined
    this.stream?.getTracks().forEach(track => track.stop())
    void this.lock?.release().catch(() => {})
  }

  close(error?: string) {
    if (this.abort.signal.aborted) return
    this.abort.abort()
    clearTimeout(this.timer)
    this.releaseAudio()
    this.socket?.close()
    this.events.closed(error)
  }
}
