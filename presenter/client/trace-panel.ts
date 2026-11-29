// The trace strip: what the target did (SQL, NoSQL, shell, outgoing requests), streamed over SSE from
// /api/trace/:variant. Every field comes from a possibly compromised target, so rows are built
// with textContent only.
import { MODES, TRACE_KINDS } from "../../packages/trace/src/types.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";

const MAX_ROWS = 200;
const MAX_DATE_MS = 8.64e15;

export function parseTraceData(data: string): TraceEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o["service"] !== "string" || typeof o["variant"] !== "string" || typeof o["detail"] !== "string") return null;
  if (!(MODES as readonly unknown[]).includes(o["mode"]) || !(TRACE_KINDS as readonly unknown[]).includes(o["kind"])) return null;
  // A Date holds at most ±8.64e15 ms; beyond that toISOString() throws.
  if (typeof o["at"] !== "number" || !(Math.abs(o["at"]) <= MAX_DATE_MS)) return null;
  return o as unknown as TraceEvent;
}

function cell(tag: string, className: string, text: string): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function row(ev: TraceEvent): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "trace-row";
  li.dataset["kind"] = ev.kind;
  li.dataset["mode"] = ev.mode;
  const time = cell("time", "trace-time", new Date(ev.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  time.setAttribute("datetime", new Date(ev.at).toISOString());
  li.append(time, cell("span", "trace-kind", ev.kind), cell("span", "trace-mode", ev.mode));
  // A fetch row is a request the target's server made, not the browser: say so (the detail names who and where).
  if (ev.kind === "fetch") li.append(cell("span", "trace-badge", "server-side request"));
  li.append(cell("code", "trace-detail", ev.detail));
  return li;
}

let clearList: (() => void) | null = null;

/** Empties the strip (after a successful Reset: the server has dropped the history too). */
export function clearTrace(): void {
  clearList?.();
}

export function initTrace(): void {
  const list = document.querySelector<HTMLOListElement>("ol[data-trace][data-variant]");
  const variant = list?.dataset["variant"];
  if (!list || !variant) return;
  const empty = document.querySelector<HTMLElement>("[data-trace-empty]");
  clearList = () => {
    list.replaceChildren();
    if (empty) empty.hidden = false;
  };
  let source: EventSource | null = null;

  const open = () => {
    source?.close();
    const es = new EventSource(`/api/trace/${encodeURIComponent(variant)}`);
    source = es;
    // The server sends its recent history first on every (re)connect, so the first message after
    // an error or a fresh open starts the list afresh instead of duplicating rows.
    let replaying = true;
    es.addEventListener("message", (m) => {
      const ev = parseTraceData(String(m.data));
      if (!ev || ev.variant !== variant) return;
      if (replaying) {
        list.replaceChildren();
        replaying = false;
      }
      const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 8;
      list.append(row(ev));
      while (list.childElementCount > MAX_ROWS) list.firstElementChild?.remove();
      if (empty) empty.hidden = true;
      if (atBottom) list.scrollTop = list.scrollHeight;
    });
    es.addEventListener("error", () => {
      replaying = true;
    });
  };

  open();
  window.addEventListener("pagehide", () => source?.close());
  // Restored from the back/forward cache: the stream was closed on pagehide, so open it again.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) open();
  });
}
