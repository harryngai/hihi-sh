---
name: hihi-shell
description: Shell/bash scripting craft for shell scripts, installers, container entrypoints and interactive TTY/ANSI UIs. Covers runtime compatibility, set -e pitfalls, CRLF from read, TTY gating, terminal dimensions and cursor updates.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# Shell scripting craft

Apply the relevant checks to the changed operation. A shell edit does not require testing unrelated prompts, platforms or services.

- Target the project's declared shell and supported platforms. Use Bash 3.2 compatibility when macOS system Bash is supported, POSIX syntax for `/bin/sh`, and modern Bash only where that version is guaranteed. Bash 3.2 has no associative arrays or `${var,,}`. With `set -u`, expand possibly-empty arrays as `${arr[@]:+"${arr[@]}"}`.
- Handle expected failures with an explicit conditional. `export` and `local` can mask a command substitution's exit status. Declare the variable first, assign separately and check the assignment, then export it if needed.
- Validate anything user-typed before it reaches `sed`, paths, or arithmetic.
- `read` may return a trailing `\r` (tmux/ssh/pty): anchor prompts at the start (`^[Yy]`, not `^[Yy]$`) and strip `\r` before numeric or path use.
- Gate interactive prompts on `[[ -t 0 ]]` with an EOF fallback (`read … || x=default`) so pipes and cron proceed instead of hanging or dying under `set -e`.
- Suppress only expected failures, such as an absent optional command. Preserve diagnostics for failures that affect the operation.
- `cmd | grep -q …` under `set -o pipefail` can fail after a match when grep exits early and the writer receives SIGPIPE. For bounded output, capture the command result, check its status, then match with `case` or a here-string. For large output, use a temporary file or a consumer that drains the stream.
- Under `set -e`, do not rely on checking `$?` after a command that may already have exited the script. Test the operation explicitly. When testing a function or command group in `if`, handle each relevant failure inside it because `errexit` is disabled in that conditional context.
- Temp files need `mktemp`, not a fixed `/tmp/<tool>_err.txt`: a constant name collides between concurrent runs and can be pre-created as a symlink by anyone.
- Command substitution `out=$(cmd)` strips all trailing newlines: re-add explicit separators when concatenating sections and count actual printed lines rather than assuming trailing blank lines survived.
- For interactive terminal size, check explicit `COLUMNS`/`LINES` overrides first, then `stty size 2>/dev/null </dev/tty` when `[[ -t 1 ]]`, before falling back to `tput cols`/`tput lines`. Note `[ -r /dev/tty ]` only checks mode bits and still succeeds without a controlling TTY (opening `/dev/tty` fails with `ENXIO`), and redirections evaluate left-to-right (`2>/dev/null` must precede `</dev/tty` or wrap `( : </dev/tty ) 2>/dev/null`).
- Gate in-place ANSI cursor updates (`\033[<N>A`) on `[[ -t 1 ]]` and output fitting within terminal rows. Keep every printed line (including headers, legends, and footers) strictly shorter than terminal width so soft wrapping cannot shift row offsets, and bound parallel background probes with a timeout and cleanup.
