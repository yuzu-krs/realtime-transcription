import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CaptionFormatter } from './captions'
import { Check, LoaderCircle, Mic, PencilLine, Square, Trash2, X } from 'lucide-react'
import { Session, type Phase } from './session'
import './style.css'

function initialSize() {
  const fallback = window.innerWidth < 768 ? 40 : 64
  try {
    const size = Number(localStorage.getItem('caption-size'))
    if (size >= 32 && size <= 120 && size % 8 === 0) return size
  } catch { /* Storage is optional. */ }
  return fallback
}

function captionText(text: string) {
  return text.split(/(\n\n)/).map((part, index) =>
    part === '\n\n' ? <span className="turn-gap" key={index}>{part}</span> : part)
}

function App() {
  const [size, setSize] = useState(initialSize)
  const paper = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('停止中')
  const [confirmed, setConfirmed] = useState('')
  const [partial, setPartial] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [retry, setRetry] = useState(false)
  const session = useRef<Session | null>(null)
  const screen = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const follow = useRef(true)
  const active = phase === '聞き取り中'
  const busy = active || phase === '接続中' || phase === '確定中'

  useEffect(() => {
    const leave = () => session.current?.close()
    window.addEventListener('pagehide', leave)
    const observer = new ResizeObserver(() => {
      const el = screen.current
      if (el && follow.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(screen.current!)
    return () => {
      leave()
      observer.disconnect()
      window.removeEventListener('pagehide', leave)
    }
  }, [])

  useLayoutEffect(() => {
    const el = screen.current!
    if (follow.current) el.scrollTop = el.scrollHeight
  }, [confirmed, partial, size, editing, error])

  useEffect(() => {
    const area = paper.current!
    let pinch: { distance: number, size: number } | undefined
    let current = initialSize()

    function resize(target: number) {
      const next = Math.max(32, Math.min(120, Math.round(target / 8) * 8))
      if (next === current) return
      current = next
      setSize(next)
      try { localStorage.setItem('caption-size', String(next)) } catch { /* Private browsing. */ }
    }

    function wheel(event: WheelEvent) {
      const field = editor.current!.hidden ? screen.current! : editor.current!
      if (!event.deltaY || (!event.ctrlKey && field.scrollHeight > field.clientHeight)) return
      event.preventDefault()
      resize(current - Math.sign(event.deltaY) * 8)
    }

    function touch(event: TouchEvent) {
      if (event.touches.length !== 2) {
        pinch = undefined
        return
      }
      const [a, b] = event.touches
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      if (!distance) return
      if (!pinch) pinch = { distance, size: current }
      if (event.cancelable) event.preventDefault()
      resize(pinch.size * distance / pinch.distance)
    }

    const controller = new AbortController()
    const options = { passive: false, signal: controller.signal }
    area.addEventListener('wheel', wheel, options)
    area.addEventListener('touchstart', touch, options)
    area.addEventListener('touchmove', touch, options)
    area.addEventListener('touchend', touch, options)
    area.addEventListener('touchcancel', touch, options)
    return () => controller.abort()
  }, [])

  function start(password?: string) {
    if (session.current) return
    setEditing(false)
    setError('')
    follow.current = true
    const captions = new CaptionFormatter(confirmed)
    const next = new Session({
      phase: setPhase,
      transcript(data, final) {
        const value = captions.format(data, final)
        if (final) setConfirmed(previous => previous + value)
        setPartial(final ? '' : value)
      },
      closed(reason) {
        session.current = null
        setPartial('')
        setError(reason ?? '')
        setPhase(reason ? '接続できません' : '停止中')
      },
      login(failed) {
        setRetry(failed)
        dialog.current?.showModal()
      },
    })
    session.current = next
    void next.start(password)
  }

  function edit() {
    setEditing(true)
    setError('')
    setPhase('停止中')
    const field = editor.current!
    field.hidden = false
    field.focus()
    field.setSelectionRange(confirmed.length, confirmed.length)
    field.scrollTop = field.scrollHeight
  }

  return <main>
    <section>
      <div role="status" className="sr-only">{phase}</div>
      <div ref={paper} className="paper" style={{fontSize: size}}>
        <div ref={screen} className="history" role="log" aria-label="字幕" hidden={editing}
          onScroll={({currentTarget: el}) => {
            follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 12
          }}>
          {captionText(confirmed)}<span className="partial">{captionText(partial)}</span>
        </div>
        <textarea hidden={!editing} ref={editor} value={confirmed} aria-label="字幕を編集"
          autoComplete="off" spellCheck={false}
          onChange={event => setConfirmed(event.target.value)} />
        {!busy && !confirmed && !editing && !error &&
          <img className="welcome" src="/conversation.svg" alt="" />}
      </div>
    </section>

    <footer>
      {error && <div className="notice">
        <div role="alert">{error}</div>
        <button aria-label="エラーを閉じる" onClick={() => {
          setError('')
          setPhase('停止中')
        }}><X /></button>
      </div>}
      <div className="actions">
        <button aria-label={editing ? '完了' : '手入力'} disabled={busy}
          onClick={() => editing ? setEditing(false) : edit()}>
          {editing ? <Check /> : <PencilLine />}
        </button>
        <button className={active ? 'stop' : busy ? 'pending' : 'start'} disabled={phase === '確定中'}
          aria-label={phase === '接続中' ? '中止' : busy ? '停止' : '開始'}
          onClick={() => busy ? session.current?.stop() : start()}>
          {active ? <Square fill="currentColor" /> : busy ? <LoaderCircle className="spinner" /> : <Mic />}
        </button>
        <button aria-label="消去" disabled={busy || !confirmed} onClick={() => {
          setConfirmed('')
          setEditing(false)
          follow.current = true
        }}><Trash2 /></button>
      </div>
    </footer>

    <dialog ref={dialog} aria-labelledby="login">
      <form onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const password = String(new FormData(form).get('password'))
        form.reset()
        dialog.current?.close()
        start(password)
      }}>
        <button type="button" aria-label="閉じる" onClick={() => dialog.current?.close()}><X /></button>
        <h2 id="login">家族用パスワード</h2>
        {retry && <p role="alert">パスワードが違います。</p>}
        <p>音声はSpeechmaticsで処理し、会話は端末に保存しません。</p>
        <input type="password" name="password" aria-label="家族用パスワード" required autoFocus />
        <button className="start">開始</button>
      </form>
    </dialog>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
