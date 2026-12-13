// A lesson page's side of the presenter channel (R12): it posts where it is (a `state`: the lesson id, the page's
// step and mode, the stage's position, never any lesson text) on load, on every stage change, on a mode switch, on
// visibilitychange and every STATE_EVERY_MS while visible; it answers a window's `hello`; and it runs a `command`
// addressed to its own PAGE_ID through the stage's own Next, Back and Reset and replay (guideCommand), so a command
// does exactly what the stage's button or key would, and nothing while the stage is closed. On pagehide it posts
// one last state with `visible: false` (F15), so a window switches to the next page at once, then closes.
import { guideCommand, stageInfo } from "./guide.ts";
import { PAGE_ID } from "./page-id.ts";
import { CHANNEL, STATE_EVERY_MS, parseChannelMessage } from "./presenter-channel.ts";
import type { StateMessage } from "./presenter-channel.ts";

let channel: BroadcastChannel | null = null;
let section: HTMLElement | null = null;
let heartbeat: number | undefined;

/** This page's state now, or null when the page's own attributes don't make a valid one. */
function currentState(visible: boolean): StateMessage | null {
  if (!section) return null;
  const data = section.dataset;
  const message = parseChannelMessage({
    v: 1,
    type: "state",
    page: PAGE_ID,
    visible,
    lesson: data["lesson"] ?? "",
    step: Number(data["step"]),
    mode: data["mode"] ?? "",
    stage: stageInfo(),
    at: Date.now(),
  });
  return message?.type === "state" ? message : null;
}

function postState(visible = document.visibilityState === "visible"): void {
  const message = currentState(visible);
  if (channel && message) channel.postMessage(message);
}

function onMessage(e: MessageEvent): void {
  const message = parseChannelMessage(e.data);
  if (!message) return;
  if (message.type === "hello") postState();
  else if (message.type === "command" && message.to === PAGE_ID) guideCommand(message.command);
}

function connect(): void {
  if (channel) return;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener("message", onMessage);
  heartbeat = window.setInterval(() => {
    // Hidden too (commands still reach a hidden page): the window says "Not connected" only when the page is gone.
    postState();
  }, STATE_EVERY_MS);
  postState();
}

function disconnect(): void {
  if (!channel) return;
  postState(false);
  window.clearInterval(heartbeat);
  channel.close();
  channel = null;
}

export function initPresenterSync(): void {
  if (typeof BroadcastChannel === "undefined") return;
  // A lesson page only (F1): the presenter window's own section is not a section.lesson.
  section = document.querySelector<HTMLElement>("section.lesson[data-lesson]");
  if (!section) return;
  document.addEventListener("presenter:stage-changed", () => postState());
  document.addEventListener("visibilitychange", () => postState());
  // A mode switch (switch.ts sets the section's data-mode) is a change too.
  new MutationObserver(() => postState()).observe(section, { attributes: true, attributeFilter: ["data-mode"] });
  window.addEventListener("pagehide", disconnect);
  // Back from the back/forward cache: the same page load, on the channel again.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) connect();
  });
  connect();
}
