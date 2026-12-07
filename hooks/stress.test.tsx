import { expect, test } from 'claude-code/testing'
import { flashRow, textOn } from './register'

const ESC = '\u001b'
const HOSTILE = [
  `${ESC}[2J${ESC}[H wipe screen`, // ANSI clear screen + cursor home
  `${ESC}]0;pwned${'\u0007'} title change`, // OSC window title
  `${ESC}]8;;https://evil.example${ESC}\\click${ESC}]8;;${ESC}\\ hyperlink`, // OSC 8 link
  'a\rb\bc\u0000d null and carriage return',
  '‮evil RTL override',
  'x'.repeat(200_000), // very long
  '🔥'.repeat(5_000), // wide chars
  '<b>html-ish</b>?', // starts with '<': should be ignored as engine-framed
  '   ', // whitespace only
]

function userRow(text: string) {
  return { role: 'user', text, toolUses: [] }
}

function mockEngine(on: any, rows: unknown[]) {
  on('session.messages', () => ({ value: rows }))
  on('command.register', () => ({ value: { command: 'q' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
}

const userMessage = (text: string) =>
  ({
    plugin: 'ques-log',
    component: 'UserMessage',
    requestId: `msg-${text.length}`,
    props: { text, origin: { kind: 'composer' }, isExpanded: true },
  }) as const

const pane = (rows = 20) =>
  ({
    plugin: 'ques-log',
    component: 'Pane',
    requestId: 'questions',
    viewport: { rows, columns: 80 },
    props: { title: 'Questions', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: rows }, view: {} },
  }) as const

test('hostile question text draws without throwing, on every surface', async ($, on) => {
  mockEngine(on, HOSTILE.map(userRow))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    for (const text of HOSTILE) {
      const ui = await $.ui.mount({ ...userMessage(text), surface } as any)
      await ui.unmount()
    }
    const list = await $.ui.mount({ ...pane(), surface } as any)
    const rows = await list.findAll?.({ type: 'Text' })
    if (rows) for (const r of rows) expect(r.text.length).toBeLessThan(90)
    await list.unmount()
  }
})

test('empty-text message is not drawn as a question box', async ($, on) => {
  mockEngine(on, [userRow('first question')])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...userMessage(''), surface: 'terminal' } as any)
  const box = await ui.find({ key: 'q1' })
  expect(box).toBeUndefined()
  await ui.unmount()
})

test('a /q with junk args does not crash', async ($, on) => {
  mockEngine(on, [userRow('one'), userRow('two')])
  on('ui.scroll', () => ({ deny: 'test' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const args of ['-5', '0', '99999999999999999999', 'NaN', '1e9', '1; rm -rf /', '\u0000', 'numbers numbers']) {
    const r = await $.command.run({ command: 'q', args } as any)
    expect(typeof (r as any).text).toBe('string')
  }
})

test('large session: 20,000 questions stay fast', async ($, on) => {
  const N = 20_000
  mockEngine(on, Array.from({ length: N }, (_, i) => userRow(`question number ${i} ${'pad '.repeat(20)}`)))

  let t = Date.now()
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const startMs = Date.now() - t

  // Worst case for numberOf: the last question (full scan of the list).
  t = Date.now()
  for (let i = 0; i < 50; i++) {
    const ui = await $.ui.mount({ ...userMessage(`question number ${N - 1 - i} ${'pad '.repeat(20)}`), surface: 'terminal' } as any)
    await ui.unmount()
  }
  const renderMs = (Date.now() - t) / 50

  t = Date.now()
  await $.command.run({ command: 'q', args: '' } as any)
  const list = await $.ui.mount({ ...pane(30), surface: 'terminal' } as any)
  const paneMs = Date.now() - t
  const shown = (await list.findAll?.({ type: 'Text' }))?.length
  await list.unmount()

  ;(globalThis as any).console?.log(`N=${N} session.start=${startMs}ms render/msg=${renderMs.toFixed(1)}ms pane=${paneMs}ms rowsDrawn=${shown}`)
  expect(renderMs).toBeLessThan(50)
  expect(paneMs).toBeLessThan(500)
})

test('/q color switches the box color and rejects unknown names', async ($, on) => {
  mockEngine(on, [userRow('colored question')])
  on('config.set', (_: unknown, e: any) => ({ value: e.value }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const bad = await $.command.run({ command: 'q', args: 'color "><script>' } as any)
  expect((bad as any).text).toStartWith('Choose a color:')

  const ok = await $.command.run({ command: 'q', args: 'color magenta' } as any)
  expect((ok as any).text).toBe('Box color set to magenta.')

  const ui = await $.ui.mount({ ...userMessage('colored question'), surface: 'terminal' } as any)
  expect((await ui.find({ key: 'q1' }))?.props.borderColor).toBe('magenta')
  await ui.unmount()
})

test('/q color survives a missing /config row', async ($, on) => {
  // A copy loaded under another name has no ques-log.boxColor row: config.set throws.
  mockEngine(on, [userRow('q')])
  on('config.set', () => {
    throw new Error('no /config row')
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const unsaved = await $.command.run({ command: 'q', args: 'color green' } as any)
  expect((unsaved as any).text).toStartWith('Box color green for this session (not saved')
})

test('color list shows under the prompt only while typing /q color', async ($, on) => {
  let draft = ''
  mockEngine(on, [])
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.edit', (_: unknown, e: any) => ({ text: e.text, cursor: e.cursor }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)

    return <Text>{`${e.props.hint} ${e.props.tail ?? ''}`}</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const hint = { plugin: 'ques-log', component: 'PromptHint', requestId: 'hint', surface: 'terminal', props: { isDraft: true, isWorking: false, hint: '? for shortcuts' } } as any
  const tailOf = async () => JSON.stringify(await $.ui.render(hint))

  for (const [text, shows] of [['/q 3', false], ['/q color', true], ['/q color mag', true], ['/q numbers', false], ['hello', false]] as const) {
    draft = text
    await ($.prompt as any).edit({ origin: { kind: 'composer' }, text, cursor: text.length, start: text.length, end: text.length, inputText: '' } as any)
    expect((await tailOf()).includes('colors: cyan')).toBe(shows)
  }
})

// The kit has no transcript to scroll, so this checks the buttons, not the jump itself.
test('desktop list: each question is a button to click', async ($, on) => {
  mockEngine(on, ['first?', 'second?', 'third?'].map(userRow))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['desktop', 'vscode'] as const) {
    const list = await $.ui.mount({ ...pane(), surface } as any)
    const second: any = await list.find({ key: 'row2' } as any)
    expect(second?.type).toBe('Button')
    expect(await list.find({ key: 'row4' } as any)).toBeUndefined()
    await list.unmount()
  }
})

// The kit has no transcript to scroll, so the flash is tested on its own with a fake $.
test('a jump flash lasts 3 seconds, and a newer jump keeps its own', async () => {
  const timers: { fn: () => void; cancelled: boolean }[] = []
  let redraws = 0
  const fake: any = {
    ui: { invalidate: () => redraws++ },
    clock: {
      after: (_ms: number, fn: () => void) => {
        const t = { fn, cancelled: false }
        timers.push(t)
        return { cancel: () => (t.cancelled = true) }
      },
    },
  }
  const flash: { n: number } = { n: 0 }

  flashRow(fake, flash, 2)
  expect(flash.n).toBe(2)
  flashRow(fake, flash, 5)
  expect(timers[0]?.cancelled).toBe(true) // the first flash cannot end the second early
  timers[1]?.fn()
  expect(flash.n).toBe(0)
  expect(redraws).toBe(3)
})

test('flashed text contrasts with every box color', () => {
  expect(textOn('cyan')).toBe('black')
  expect(textOn('yellowBright')).toBe('black')
  expect(textOn('blue')).toBe('white')
  expect(textOn('red')).toBe('white')
})
