// What the Send button says after POST /api/terminal/send. A pure function, so it is unit-tested in Node.

export function sendResultText(status: number): string {
  switch (status) {
    case 204:
      return "Sent — go to the terminal";
    case 200:
      // Type mode only: typed and run, and the command had not ended when the keys service stopped waiting.
      return "Sent, and the command is still running after 90 s";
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
