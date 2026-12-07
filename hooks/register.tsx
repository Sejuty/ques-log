import type { EngineInterface, Register } from 'claude-code'

const PANE = 'questions'

// Engine-framed rows (command output, task notifications, reminders) start with a tag; typed questions do not.
const isTyped = (text: string) => text.trim() !== '' && !text.trimStart().startsWith('<') && !text.startsWith('/')

// Strip control characters (escape sequences) except newline and tab: the engine refuses a tree holding them.
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')

const short = (text: string) => clean(text).replace(/\s+/g, ' ').slice(0, 70)

// A transcript message is reached by its render requestId (the message id), not by a key drawn inside it.
// Rows printed before a reload never redraw, so fall back to the stored message's uuid.
async function jump($: EngineInterface, n: number, drawnId: string | undefined, flash: Flash) {
  let requestId = drawnId

  if (!requestId) {
    const rows = await $.session.messages({ last: 4096 })
    const typed = 'deny' in rows ? [] : rows.filter(m => m.role === 'user' && !m.toolResults?.length && isTyped(m.text))
    requestId = typed[n - 1]?.uuid
  }

  if (!requestId) return `Q${n} not found in this session.`

  const r = await $.ui.scroll({ to: { requestId }, block: 'start' })

  if ('deny' in r) return `Could not jump to Q${n}: ${r.deny}. Use Ctrl+O then { / }.`

  flashRow($, flash, n)

  return `Jumped to Q${n}.`
}

// The question just jumped to, drawn filled for a few seconds.
type Flash = { n: number; timer?: { cancel: () => void } }

export function flashRow($: EngineInterface, flash: Flash, n: number) {
  flash.timer?.cancel() // a newer jump owns the flash
  flash.n = n
  $.ui.invalidate('ui.render')
  flash.timer = $.clock.after(3000, () => {
    flash.n = 0
    $.ui.invalidate('ui.render')
  })
}

// Jump to question n, close the list and say how it went.
async function pick($: EngineInterface, n: number, drawnId: string | undefined, flash: Flash) {
  const text = await jump($, n, drawnId, flash)
  await $.ui.close({ id: PANE })
  $.ui.toast(text)
}

const COLORS = ['cyan', 'magenta', 'yellow', 'green', 'blue', 'red', 'white', 'gray', 'cyanBright', 'magentaBright', 'yellowBright', 'greenBright', 'blueBright', 'redBright']

// Text color that stands out on each box color when it fills the box.
const DARK = ['blue', 'red', 'magenta', 'gray', 'blueBright']
export const textOn = (bg: string) => (DARK.includes(bg) ? 'white' : 'black')

async function draftIsColor($: EngineInterface) {
  return /^\/q\s+color\b/.test((await $.prompt.read()).text)
}

export const register: Register = (on, options) => {
  let color = typeof options.boxColor === 'string' && COLORS.includes(options.boxColor) ? options.boxColor : 'cyan'

  // shortcut: duplicate question text shares one number; upgrade by keying on row uuid if the API exposes it.
  const questions: string[] = []

  const numberOf = (text: string) => (isTyped(text) ? questions.findIndex(q => q === text || q.startsWith(text)) + 1 : 0)
  const rowIds = new Map<number, string>()
  // shortcut: the toggle resets on restart; persist it in $.store if people want it to stick.
  let showNumbers = false
  const flash: Flash = { n: 0 }

  on('session.start', async ($, e, next) => {
    const rows = await $.session.messages()

    if (!('deny' in rows)) {
      for (const m of rows) {
        if (m.role === 'user' && !m.toolResults?.length && isTyped(m.text)) questions.push(m.text)
      }
    }

    await $.command.register({
      name: 'q',
      description: 'Pick a question to jump to, /q <n>, /q numbers, or /q color <name>',
      argumentHint: '[<n> | numbers | color <name>]',
    })

    return next(e)
  })

  // Show the color list under the prompt only while the draft reads "/q color".
  let isTypingColor = false

  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    const now = await draftIsColor($)

    if (now !== isTypingColor) {
      isTypingColor = now
      $.ui.invalidate('ui.render')
    }

    return r
  })

  on('prompt.change', async ($, e, next) => {
    const r = await next(e)
    const now = await draftIsColor($)

    if (now !== isTypingColor) {
      isTypingColor = now
      $.ui.invalidate('ui.render')
    }

    return r
  })

  on('ui.render', { component: 'PromptHint' }, ($, e, next) =>
    isTypingColor ? next({ ...e, props: { ...e.props, tail: `colors: ${COLORS.join(' ')}` } }) : next(e),
  )

  on('prompt.submit', ($, e, next) => {
    if (e.origin.kind === 'composer' && isTyped(e.text)) questions.push(e.text)

    return next(e)
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const n = numberOf(e.props.text)

    if (n === 0) return next(e)

    rowIds.set(n, e.requestId)

    const { Box, Text } = $.ui.resolve(e)
    const isFlash = flash.n === n
    const fg = isFlash ? textOn(color) : undefined

    return (
      // Draw the text ourselves: the engine's own row carries a top margin that showed as a blank line inside the border.
      <Box
        key={`q${n}`}
        flexDirection="column"
        borderStyle="round"
        borderColor={color}
        backgroundColor={isFlash ? color : undefined}
        paddingX={1}
        marginTop={1}
      >
        {showNumbers && (
          <Text bold color={fg ?? color}>
            Q{n}
          </Text>
        )}
        <Text color={fg} bold={isFlash}>
          {clean(e.props.text)}
        </Text>
      </Box>
    )
  })

  on('command.run', { command: 'q' }, async ($, e) => {
    if (e.args.trim() === 'numbers') {
      showNumbers = !showNumbers

      return { text: `Question numbers ${showNumbers ? 'shown' : 'hidden'} on new messages.` }
    }

    const [sub, arg] = e.args.trim().split(/\s+/)

    if (sub === 'color') {
      if (!arg || !COLORS.includes(arg)) return { text: `Choose a color: ${COLORS.join(', ')}. Example: /q color magenta` }

      color = arg
      $.ui.invalidate('ui.render')
      // Saved as the plugin's boxColor option; setting it reloads the module with the new value.
      // config.set throws (not denies) when the row is missing, e.g. a copy loaded under another name.
      const why = await $.config.set({ key: 'ques-log.boxColor', value: arg }).then(
        r => r.deny,
        (err: unknown) => String(err instanceof Error ? err.message : err),
      )

      return { text: why ? `Box color ${arg} for this session (not saved: ${why}).` : `Box color set to ${arg}.` }
    }

    const n = parseInt(e.args, 10)

    if (n) return { text: await jump($, n, rowIds.get(n), flash) }

    if (questions.length === 0) return { text: 'No questions yet.' }

    sel = questions.length - 1
    await $.ui.open({ id: PANE, title: 'Questions', focus: true, closeOnEscape: true })

    return { text: '↑/↓ (or k/j) to move, Enter to jump, Esc to close. In the desktop app, click a question.' }
  })

  // The list draws its own highlight and handles its own keys: the focus ring of
  // Buttons in a scrolling pane lost the highlight and never followed it.
  let sel = 0

  on('ui.key', { requestId: PANE }, async ($, e, next) => {
    const last = questions.length - 1
    const step: Record<string, number> = { up: -1, k: -1, down: 1, j: 1, pageup: -10, pagedown: 10 }

    if (e.key in step) {
      sel = Math.min(last, Math.max(0, sel + (step[e.key] ?? 0)))
    } else if (e.key === 'home' || e.key === 'g') {
      sel = 0
    } else if (e.key === 'end' || e.key === 'G') {
      sel = last
    } else if (e.key === 'return') {
      await pick($, sel + 1, rowIds.get(sel + 1), flash)

      return {}
    } else {
      return next(e)
    }

    $.ui.invalidate('ui.render')

    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)

    // Only the terminal sends keys (ui.key); elsewhere each question is a button to click.
    if (e.surface !== 'terminal') {
      // shortcut: lists only the newest 500 questions, page the list if someone needs more.
      const from = Math.max(0, questions.length - 500)

      return (
        <Box flexDirection="column">
          {questions.slice(from).map((q, i) => {
            const n = from + i + 1

            return (
              <Button key={`row${n}`} plain onPress={() => pick($, n, rowIds.get(n), flash)}>
                {`Q${n}  ${short(q)}`}
              </Button>
            )
          })}
        </Box>
      )
    }

    // Draw only the rows that fit, keeping the selected one in view.
    const room = Math.max(3, (e.viewport?.rows ?? 20) - 2)
    const start = Math.max(0, Math.min(sel - Math.floor(room / 2), questions.length - room))
    const shown = questions.slice(start, start + room)

    return (
      <Box flexDirection="column">
        {shown.map((q, i) => {
          const n = start + i + 1
          const isSel = n - 1 === sel

          return (
            <Text key={`row${n}`} color={isSel ? color : undefined} bold={isSel} inverse={isSel}>
              {isSel ? '› ' : '  '}Q{n}  {short(q)}
            </Text>
          )
        })}
      </Box>
    )
  })
}
