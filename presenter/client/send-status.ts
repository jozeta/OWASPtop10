// What the Send button says after POST /api/terminal/send. Pure functions, so they are unit-tested in Node.

export function sendResultText(status: number): string {
  switch (status) {
    case 204:
      return "Sent — go to the terminal";
    case 200:
      // Type mode only: typed and run, and the command had not ended when the keys service stopped waiting.
      return "Sent, still running; press Ctrl+C in the terminal before the next command";
    case 400:
      return "Not sent: that text can't be sent to the terminal";
    case 403:
      return "Not sent: the presenter refused it (open the presenter at 127.0.0.1)";
    case 409:
      return "Not sent: the terminal is busy typing";
    case 502:
      return "Not sent: the attacker terminal isn't reachable";
    default:
      return `Not sent: the presenter answered ${status}`;
  }
}

// The presenter's 409 text when another program is in front of the shell (presenter/src/terminal.ts).
export const STILL_RUNNING = "the command before is still running";

/** A guided terminal step's status line when its command was typed and run but still runs after the wait. */
export const STILL_RUNNING_NOTE = "Done, still running; press Ctrl+C in the terminal before the next command";

/**
 * A Send's outcome: `sent` when the presenter took it (204, or a type run's 200 running: typed and run, still
 * running after 90 s), the button's label, and a note for the guided step's status line (null: plain "Done").
 * `error` is a 409's error text, else null.
 */
export function sendOutcome(status: number, error: unknown): { sent: boolean; label: string; note: string | null } {
  if (status === 409 && error === STILL_RUNNING) {
    return { sent: false, label: "Not sent: the command before is still running (press Ctrl+C in the terminal)", note: null };
  }
  return { sent: status === 204 || status === 200, label: sendResultText(status), note: status === 200 ? STILL_RUNNING_NOTE : null };
}
