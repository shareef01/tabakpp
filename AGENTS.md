# AGENTS.md

Instructions for AI coding agents working in this repository.

## Android emulator lifecycle (mandatory)

**Always shut down the Android emulator with `adb emu kill` as soon as emulator
tests or verification finish, even if the tests fail. Never leave
`qemu-system-x86` running idle.**

- Every script that starts an Android emulator must register cleanup so it runs
  on success, failure, and interruption:

  ```bash
  trap 'adb emu kill 2>/dev/null || true' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  ```

  When more than one device is attached, target the emulator explicitly (this
  repository's verification sessions have run with a physical phone connected
  as well):

  ```bash
  cleanup() { adb -s "${ANDROID_SERIAL:-emulator-5554}" emu kill 2>/dev/null || true; }
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  ```

- Before finishing a task that used an emulator, confirm it is gone:
  `adb devices` must not list `emulator-*`, and `pgrep -a qemu-system` must show
  no Android emulator process. If either is still present, run
  `adb emu kill` and wait for the process to exit.
- The emulator step in `.github/workflows/android-integration.yml` owns the
  emulator lifecycle and cleans up in a trap. Preserve that cleanup — including
  the signal traps — if you edit the workflow.
