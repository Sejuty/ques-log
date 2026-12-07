# ques-log

A Claude Code plugin that makes your own questions easy to spot and easy to get back to in long chats.

In a long Claude Code session, your questions get buried between Claude's answers. ques-log fixes that:

- **Your questions stand out.** Every question you type is drawn inside a cyan rounded box, so you can tell it apart from Claude's replies at a glance.
- **A list of everything you asked.** Type `/q` to open a "Questions" pane listing all your questions in this session. Move with ↑/↓ (or k/j, PgUp/PgDn, Home/End), press Enter to jump to one, Esc to close. In the desktop app, click a question instead. The question you land on lights up in your box color for 3 seconds.
- **Jump straight to a question.** `/q 3` jumps to your third question.
- **Pick your color.** `/q color magenta` (or `/config`, "Question box color") switches the box from cyan to any of 14 terminal colors: cyan, magenta, yellow, green, blue, red, white, gray, and the bright versions of the first six. The choice is saved.
- **Optional numbers.** `/q numbers` shows a `Q1`, `Q2`, ... label on each question box. Run it again to hide them. Hidden by default.

It works in any terminal where Claude Code runs (VS Code's terminal, iTerm, GNOME Terminal, and so on).

## Install

**Requires Claude Code 2.1.337 or newer** (run `claude --version`; update with `claude update`). Older versions fail with `Failed to load hooks ... expected record, received undefined`, because they do not support plugins that draw on screen.

At the prompt of a Claude Code session in your terminal:

```
/plugin install ques-log --marketplace Sejuty/ques-log
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

Or from your shell:

```
claude plugin install ques-log --marketplace Sejuty/ques-log
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `Sejuty/ques-log`, then **Add plugin**.

## Commands

| Command | What it does |
| --- | --- |
| `/q` | Opens the Questions pane. ↑/↓ or k/j to move, Enter to jump, Esc to close. Desktop app: click one. |
| `/q <n>` | Jumps to question number `n`. |
| `/q numbers` | Shows or hides the `Q<n>` label on question boxes. |
| `/q color <name>` | Changes the box color and saves it. `/q color` lists the colors. |

## Known limits

- Only messages you type count as questions. Slash commands, command output and background notifications are left out.
- Two questions with the exact same text share one number.
- Jumping needs Claude Code's fullscreen renderer. In the default renderer, text already printed to the terminal cannot be scrolled by the app. Turn fullscreen on with `/tui fullscreen`.
- Toggling numbers only affects messages drawn after the toggle, and the setting resets when Claude Code restarts.

## Update

```
claude plugin update ques-log
```

Then run `/reload-plugins` in an open session.

## License

MIT. See [LICENSE](LICENSE).
