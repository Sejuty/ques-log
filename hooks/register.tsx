import type { EngineInterface, Register } from 'claude-code'

const PANE = 'questions'

// Engine-framed rows (command output, task notifications, reminders) start with a tag; typed questions do not.
const isTyped = (text: string) => text.trim() !== '' && !text.trimStart().startsWith('<') && !text.startsWith('/')

const short = (text: string) => text.replace(/\s+/g, ' ').slice(0, 70)

// A transcript message is reached by its render requestId (the message id), not by a key drawn inside it.
// Rows printed before a reload never redraw, so fall back to the stored message's uuid.
async function jump($: EngineInterface, n: number, drawnId: string | undefined) {
  let requestId = drawnId

  if (!requestId) {
    const rows = await $.session.messages({ last: 4096 })
    const typed = 'deny' in rows ? [] : rows.filter(m => m.role === 'user' && !m.toolResults?.length && isTyped(m.text))
    requestId = typed[n - 1]?.uuid
  }

  if (!requestId) return `Q${n} not found in this session.`

  const r = await $.ui.scroll({ to: { requestId }, block: 'start' })

  return 'deny' in r ? `Could not jump to Q${n}: ${r.deny}. Use Ctrl+O then { / }.` : `Jumped to Q${n}.`
}

export const register: Register = on => {
  // shortcut: duplicate question text shares one number; upgrade by keying on row uuid if the API exposes it.
  const questions: string[] = []

  const numberOf = (text: string) => questions.findIndex(q => q === text || q.startsWith(text)) + 1
  const rowIds = new Map<number, string>()
  // shortcut: the toggle resets on restart; persist it in $.store if people want it to stick.
  let showNumbers = false

  on('session.start', async ($, e, next) => {
    const rows = await $.session.messages()

    if (!('deny' in rows)) {
      for (const m of rows) {
        if (m.role === 'user' && !m.toolResults?.length && isTyped(m.text)) questions.push(m.text)
      }
    }

    await $.command.register({ name: 'q', description: 'Pick a question to jump to, /q <n>, or /q numbers to toggle Q labels' })

    return next(e)
  })

  on('prompt.submit', ($, e, next) => {
    if (e.origin.kind === 'composer' && isTyped(e.text)) questions.push(e.text)

    return next(e)
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const n = numberOf(e.props.text)

    if (n === 0) return next(e)

    rowIds.set(n, e.requestId)

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box key={`q${n}`} flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
        {showNumbers && (
          <Text bold color="cyan">
            Q{n}
          </Text>
        )}
        {await next(e)}
      </Box>
    )
  })

  on('command.run', { command: 'q' }, async ($, e) => {
    if (e.args.trim() === 'numbers') {
      showNumbers = !showNumbers

      return { text: `Question numbers ${showNumbers ? 'shown' : 'hidden'} on new messages.` }
    }

    const n = parseInt(e.args, 10)

    if (n) return { text: await jump($, n, rowIds.get(n)) }

    if (questions.length === 0) return { text: 'No questions yet.' }

    await $.ui.open({ id: PANE, title: 'Questions', focus: true, closeOnEscape: true })

    return { text: 'Arrow keys or Tab to move, Enter to jump, Esc to close.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button } = $.ui.resolve(e)
    const last = questions.length

    return (
      <Box flexDirection="column" overflowY="scroll">
        {questions.map((q, i) => (
          <Button
            key={`row${i + 1}`}
            label={`Q${i + 1}  ${short(q)}`}
            autoFocus={i + 1 === last ? true : undefined}
            onPress={async () => {
              const text = await jump($, i + 1, rowIds.get(i + 1))
              await $.ui.close({ id: PANE })
              $.ui.toast(text)
            }}
          />
        ))}
      </Box>
    )
  })
}
