import { test, expect } from '@playwright/test'

test('マイク拒否後も確定字幕を保持する', async ({ page }) => {
  await page.route('**/api/speech-token', route => route.fulfill({ json: {key_value: 'test'} }))
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError') }
  })
  await page.goto('/')
  await page.getByRole('button', {name:'手入力'}).click()
  await page.locator('textarea').fill('また明日')
  await page.getByRole('button', {name:'完了', exact:true}).click()
  await page.getByRole('button', {name:'開始'}).click()
  await expect(page.getByRole('alert')).toContainText('許可')
  await expect(page.getByRole('log')).toHaveText('また明日')
  await expect(page.getByRole('button', {name:'開始'})).toBeEnabled()
})

test('読み返し中は追従を止め、最下部で再開する', async ({ page }) => {
  await page.route('**/api/speech-token', route => route.fulfill({ json: {key_value: 'test'} }))
  let append: (value: string) => void
  await page.routeWebSocket('wss://global.rt.speechmatics.com/**', socket => {
    append = transcript => socket.send(JSON.stringify({message:'AddTranscript', metadata:{transcript}}))
    socket.onMessage(data => {
      if (typeof data === 'string' && JSON.parse(data).message === 'StartRecognition') {
        socket.send(JSON.stringify({message:'RecognitionStarted'}))
        append('今日はいい天気です。'.repeat(32))
      }
    })
  })
  await page.goto('/')
  const history = page.getByRole('log')
  await page.getByRole('button', {name:'開始'}).click()
  const bottom = () => history.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect.poll(() => history.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await history.evaluate(el => el.scrollTop = 0)
  await page.waitForFunction(() => document.querySelector('[role=log]')?.scrollTop === 0, null, {polling:'raf'})
  append!('明日は雨です。'.repeat(10))
  await expect(history).toContainText('明日は雨')
  expect(await history.evaluate(el => el.scrollTop)).toBe(0)
  await history.evaluate(el => el.scrollTop = el.scrollHeight)
  await expect.poll(bottom).toBeLessThan(2)
  append!('あさっては晴れ。'.repeat(10))
  await expect(history).toContainText('あさっては晴れ')
  await expect.poll(bottom).toBeLessThan(2)
})

test('指で広げると字幕だけが拡大し、閉じると元に戻る', async ({ browser }) => {
  const page = await browser.newPage({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}})
  try {
    await page.goto('/')
    const history = page.getByRole('log')
    await expect(history).toHaveCSS('font-size', '40px')
    const client = await page.context().newCDPSession(page)
    const fingers = (radius: number) => [{x: 195 - radius, y: 340}, {x: 195 + radius, y: 340}]
    await client.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:fingers(50)})
    await client.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:fingers(100)})
    await expect(history).toHaveCSS('font-size', '80px')
    await client.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:fingers(50)})
    await client.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]})
    await expect(history).toHaveCSS('font-size', '40px')
    expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1)
  } finally {
    await page.close()
  }
})

test('手入力・サイズ・折り返し・画面回転・消去', async ({ page }) => {
  await page.setViewportSize({width: 375, height: 812})
  await page.goto('/')
  const history = page.getByRole('log')
  await expect(page.locator('footer, .paper')).toHaveText(['', ''])
  await expect(history).toHaveCSS('font-size', '40px')
  await history.hover()
  await page.mouse.wheel(0, -100)
  await expect(history).toHaveCSS('font-size', '48px')
  await page.mouse.wheel(0, 100)
  await expect(history).toHaveCSS('font-size', '40px')
  await page.getByRole('button', {name:'手入力'}).click()
  await page.locator('textarea').fill('今日は行くで')
  await page.getByRole('button', {name:'完了', exact:true}).click()
  await page.getByRole('button', {name:'手入力'}).click()
  await page.locator('textarea').fill('今日は行かへんで。'.repeat(16) + 'A'.repeat(50))
  await page.getByRole('button', {name:'完了', exact:true}).click()
  await history.hover()
  await expect.poll(() => history.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  const before = await history.evaluate(el => el.scrollTop)
  await page.mouse.wheel(0, -100)
  await expect.poll(() => history.evaluate(el => el.scrollTop)).toBeLessThan(before)
  await expect(history).toHaveCSS('font-size', '40px')
  await page.keyboard.down('Control')
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await expect(history).toHaveCSS('font-size', '120px')
  for (const [width, height] of [[375,812], [812,375], [768,1024], [1280,800]]) {
    await page.setViewportSize({width, height})
    expect(await history.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight > 0)).toBe(true)
    for (const button of await page.locator('button:visible').all()) await expect(button).toBeInViewport({ratio: 1})
  }
  await page.reload()
  await expect(history).toBeEmpty()
  await expect(history).toHaveCSS('font-size', '120px')
  await page.getByRole('button', {name:'手入力'}).click()
  await page.locator('textarea').fill('お元気ですか')
  await page.getByRole('button', {name:'完了', exact:true}).click()
  await page.getByRole('button', {name:'消去', exact:true}).click()
  await expect(history).toBeEmpty()
})

test('句点と発話の間で改行し、仮字幕の訂正でも改行を重複させない', async ({ page }) => {
  await page.route('**/api/speech-token', route => route.fulfill({json: {key_value: 'test'}}))
  let send: (transcript: string, start_time: number, end_time: number, final?: boolean) => void
  await page.routeWebSocket('wss://global.rt.speechmatics.com/**', socket => {
    send = (transcript, start_time, end_time, final = true) => socket.send(JSON.stringify({
      message: final ? 'AddTranscript' : 'AddPartialTranscript',
      metadata: {transcript, start_time, end_time},
    }))
    socket.onMessage(data => {
      if (typeof data !== 'string' || JSON.parse(data).message !== 'StartRecognition') return
      socket.send(JSON.stringify({message:'RecognitionStarted'}))
      send('今日は', 0, 0.5)
      send('どうする？「行こう！」次は', 0.6, 3)
      socket.send(JSON.stringify({
        message: 'AddTranscript', metadata: {transcript:'お昼そのあと'},
        results: [
          {start_time:3.1, end_time:3.8, alternatives:[{content:'お昼'}]},
          {start_time:5, end_time:5.5, alternatives:[{content:'そのあと'}]},
        ],
      }))
    })
  })
  await page.goto('/')
  await page.getByRole('button', {name:'開始'}).click()
  const history = page.getByRole('log')
  const text = '今日はどうする？\n「行こう！」\n次はお昼\nそのあと'
  await expect(history).toHaveJSProperty('textContent', text)
  send!('買い物', 6.8, 7.5, false)
  await expect(history).toHaveJSProperty('textContent', text + '\n買い物')
  send!('買い物しよう。', 6.8, 8)
  send!(' また明日。', 8.1, 9)
  await expect(history).toHaveJSProperty('textContent', text + '\n買い物しよう。\nまた明日。')
  await expect(history).toHaveCSS('white-space-collapse', 'preserve')
})

test('話者交代でだけ間を空け、仮の話者変更や句読点で空行を増やさない', async ({ page }) => {
  await page.route('**/api/speech-token', route => route.fulfill({json: {key_value: 'test'}}))
  let send: (words: string[][], final?: boolean) => void
  await page.routeWebSocket('wss://global.rt.speechmatics.com/**', socket => {
    send = (words, final = true) => socket.send(JSON.stringify({
      message: final ? 'AddTranscript' : 'AddPartialTranscript',
      metadata: {transcript: words.map(([content]) => content).join('')},
      results: words.map(([content, speaker]) => ({
        type: content === '？' ? 'punctuation' : 'word',
        alternatives: [{content, speaker}],
      })),
    }))
    socket.onMessage(data => {
      if (typeof data !== 'string') return
      const request = JSON.parse(data)
      if (request.message !== 'StartRecognition') return
      expect(request.transcription_config.diarization).toBe('speaker')
      socket.send(JSON.stringify({message:'RecognitionStarted'}))
      send([['今日は','S1'], ['行く','S1'], ['？','S2'], ['うん','S2']])
    })
  })
  await page.goto('/')
  await page.getByRole('button', {name:'開始'}).click()
  const log = page.getByRole('log')
  const text = '今日は行く？\n\nうん'
  await expect(log).toHaveJSProperty('textContent', text)
  send!([['あとで','S1']], false)
  await expect(log).toHaveJSProperty('textContent', text + '\n\nあとで')
  send!([['あとで','S2'], ['行く','UU'], ['待ってる','S1']])
  await expect(log).toHaveJSProperty('textContent', text + 'あとで行く\n\n待ってる')
  await expect(log.locator('.turn-gap')).toHaveCount(2)
  await expect(log.locator('.turn-gap').first()).toHaveCSS('display', 'block')
})

test('マイク入力・途中結果・確定・再開・切断', async ({ page }) => {
  let tokens = 0
  await page.route('**/api/speech-token', route => route.fulfill({json: {key_value: 'test' + ++tokens}}))
  let chunks = 0
  let last = -1
  await page.routeWebSocket('wss://global.rt.speechmatics.com/**', ws => {
    ws.onMessage(data => {
      if (typeof data !== 'string') {
        chunks++
        return
      }
      const request = JSON.parse(data)
      const send = (message: string, transcript = '') => ws.send(JSON.stringify({message, metadata: {transcript}}))
      if (request.message === 'StartRecognition') {
        send('RecognitionStarted')
        if (tokens === 1) {
          send('AddPartialTranscript', 'きょ')
          send('AddTranscript', '今日は')
          send('AddPartialTranscript', '行く')
          send('AddPartialTranscript', '行かへん')
        } else {
          send('AddTranscript', '明日')
          send('AddPartialTranscript', '未確定')
          ws.close({code: 1011})
        }
      } else if (request.message === 'EndOfStream') {
        last = request.last_seq_no
        send('AddTranscript', '行かへんで。')
        send('EndOfTranscript')
      }
    })
  })
  await page.goto('/')
  const history = page.getByRole('log')
  await page.getByRole('button', {name:'開始', exact:true}).click()
  await expect(history).toHaveText('今日は行かへん')
  await expect(page.locator('footer')).toHaveText('')
  await expect(page.locator('.paper')).toHaveText('今日は行かへん', {useInnerText:true})
  await expect(page.getByRole('button', {name:'消去', exact:true})).toBeDisabled()
  await expect.poll(() => chunks).toBeGreaterThan(1)
  await page.getByRole('button', {name:'停止', exact:true}).click()
  await expect(history).toHaveText('今日は行かへんで。')
  await expect(page.getByRole('status')).toHaveText('停止中')
  expect(last).toBe(chunks)
  await page.getByRole('button', {name:'開始', exact:true}).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(history).toHaveJSProperty('textContent', '今日は行かへんで。\n明日')
  await expect(page.getByRole('button', {name:'手入力'})).toBeEnabled()
  expect(tokens).toBe(2)
})

test('設定がないときも筆談を継続できる', async ({ page }) => {
  await page.route('**/api/speech-token', route => route.fulfill({ status: 503 }))
  await page.goto('/')
  await page.getByRole('button', {name:'開始', exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('設定')
  await page.getByRole('button', {name:'手入力'}).click()
  await expect(page.locator('textarea')).toBeEditable()
})

test('認証APIは外部オリジン、未認証、過剰な要求を拒否する', async ({ request, baseURL }) => {
  const url = '/api/speech-token'
  const headers = { Origin: baseURL!, 'X-Captions': '1' }
  const rejected = await request.post(url, {headers: {...headers, Origin:'https://example.org'}})
  expect(rejected.status()).toBe(403)
  expect(rejected.headers()['cache-control']).toContain('no-store')
  expect((await request.post(url, {headers})).status()).toBe(401)
  const invalid = {...headers, 'X-Family-Password': 'wrong'}
  for (let i = 0; i < 8; i++) {
    expect((await request.post(url, {headers: invalid})).status()).toBe(401)
  }
  expect((await request.post(url, {headers: invalid})).status()).toBe(429)
})
