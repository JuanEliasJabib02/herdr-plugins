// The modal a click on a process opens (agent-processes D10): the agent, the
// command, its time, ports and Matar, and the end of what it is printing, read
// every second while it is open. It is a copy of this mod's view in a dialog,
// which main.js gives to ProcessOutput by its `props().output`. Also what it
// shares with the process's row in the list: opening it, the line of its time
// and ports, and Matar. What it reads and says of a process is
// processes-model.js's.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { theme, props, settings, openOverlay, closeOverlay, exec, checking, window as appWindow } from "herdr";
import { age, metaOf, tip, keyOf, armed, newOutput, followOutput, atEnd, following, modalSize, killState, killLabel, clickKill } from "./processes-model.js";

// How often the output is read, and on every which read the ports again.
const OUTPUT_MS = 1000;
const PORTS_EVERY = 5;
const UNREADABLE = "La salida de este proceso no se puede leer";
const NOTHING = "Todav\u00eda no ha impreso nada";

// The only place that opens it. `target`: { agent, note, p }.
export function openProcessOutput(target) {
  // A dialog doesn't shrink to its window by itself, and only GPUI's own
  // `window` (not herdr's window()) says how big that is.
  const viewport = typeof window === "undefined" ? null : window.viewport_size?.();
  const zoom = Number(settings()?.zoom);
  openOverlay({ mod: "projects-agents", kind: "dialog", ...modalSize(viewport, zoom > 0 ? zoom : 1), props: { output: target } });
}

// Under a command: how long it has run, its ports, and a kill that failed.
export function metaLine(t, kills, p) {
  return h_flex().gap(4).text_size(11).text_color(t.dim).child(metaOf(p))
    .when(kills.failed.has(keyOf(p)), (el) => el.child(div().text_color(t.ansi9).child("\u00b7 No se pudo")));
}

// Matar, the same in the row and in the modal; `done(cx)` runs after a kill.
export function killButton(t, id, kills, p, done) {
  const now = Date.now();
  const asking = armed(kills.asked, p, now);
  return div()
    .id(id)
    .h(24)
    .px(8)
    .flex()
    .flex_none()
    .items_center()
    .rounded(6)
    .text_size(11)
    .font_medium()
    .cursor_pointer()
    .when(asking, (el) => el.bg(t.ansi9).text_color(t.canvas))
    .when(!asking, (el) => el.text_color(t.muted).hover((s) => s.bg(t.ansi9 + "26").text_color(t.ansi9)))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      clickKill(kills, p, { exec, cx, done });
    })
    .child(killLabel(kills, p, now));
}

// What the modal's head draws of a read: two with the same key look the same.
const drawn = (seen) => JSON.stringify([age(seen.p), seen.p.ports, seen.ended, seen.unreadable]);

export default class ProcessOutput {
  init({ output: { agent, note, p }, overlay }, cx) {
    this.overlay = overlay;
    this.agent = agent;
    this.note = note;
    this.seen = newOutput(p);
    this.kills = killState();
    this.reads = 0;
    this.reading = false;
    this.again = false;
    this.scroll = ScrollHandle.new();
    // The lines on screen (`seen` has the newest) and whether the end is followed.
    this.lines = null;
    this.follow = { on: true };
    this.handle = cx.focus_handle();
    this.handle.focus();
    // The dialog may take the keyboard a moment after it opens (mods/prompt).
    cx.timer.after(600, () => this.handle.focus());
    cx.timer.every(OUTPUT_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  // While the end is followed, draws the newest lines and goes to it. Scrolled
  // up, the lines on screen stay: the end of the file loses lines at its front,
  // which would slide the text being read away. → whether the body changed.
  catchUp() {
    this.follow = following(this.follow, this.scroll, settings()?.zoom);
    const { lines } = this.seen;
    if (!lines || (!this.follow.on && this.lines?.length)) return false;
    // Nothing new, and no window change left the end behind.
    if (lines.join("\n") === this.lines?.join("\n") && atEnd(this.scroll)) return false;
    this.lines = lines;
    if (lines.length) this.scroll.scroll_to_item(lines.length);
    return true;
  }

  // One read at a time, none while the window is hidden, and none once the
  // process has ended and been read, though its last lines may still wait to be
  // drawn. `after`: a kill just ran, so a read in flight is followed by another.
  read(cx, after = false) {
    if (this.reading) {
      this.again ||= after;
      return;
    }
    if (checking() || appWindow()?.visible === false) return;
    if (this.seen.ended) {
      if (this.catchUp()) cx.notify();
      return;
    }
    this.reading = true;
    const ports = ++this.reads % PORTS_EVERY === 0;
    cx.spawn(async (cx) => {
      try {
        const seen = await followOutput(this.seen, { exec, ports });
        const head = drawn(seen) !== drawn(this.seen);
        this.seen = seen;
        // Asked before any new line is laid out.
        if (this.catchUp() || head) cx.notify();
      } finally {
        this.reading = false;
        if (this.again) {
          this.again = false;
          this.read(cx);
        }
      }
    });
  }

  render() {
    const t = theme();
    const { p, ended, unreadable } = this.seen;
    const { lines } = this;
    const mono = settings().font_family ?? "JetBrains Mono";
    const message = unreadable ? UNREADABLE : lines?.length === 0 ? NOTHING : null;
    const head = v_flex().id("out-head").flex_none().px(16).pt(12).pb(10).gap(8).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).truncate().text_size(14).font_semibold().child(this.agent))
          .when(Boolean(this.note), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${this.note}`))))
        .child(div().id("out-close").w(24).h(24).flex().flex_none().items_center().justify_center().rounded(6)
          .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => closeOverlay(this.overlay))
          .child(svg("mods/workspace-chrome/x.svg").size(14))))
      // Up to 3 lines; the tooltip has it too.
      .child(div().id("out-command").flex_none().max_h(54).overflow_hidden().font_family(mono).text_size(12).line_height("18px").tooltip(tip(p.name)).child(p.name))
      .child(h_flex().gap(8).items_center()
        .child(metaLine(t, this.kills, p).id("out-meta").flex_1())
        .child(ended
          ? div().h(24).px(8).flex().flex_none().items_center().text_size(11).font_medium().text_color(t.dim).child("Termin\u00f3")
          : killButton(t, "out-kill", this.kills, p, (cx) => this.read(cx, true))));
    // A line each, so the view can be sent to the last one: what is after
    // them is the room under it.
    const body = v_flex().id("out-body").flex_1().min_h(0).px(16).pt(10).bg(t.background).text_size(12).line_height("17px")
      .overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
      .children(message
        ? [div().text_color(t.dim).child(message)]
        : [...(lines ?? []).map((line) => div().flex_none().font_family(mono).child(line || " ")), div().flex_none().h(10)]);
    return v_flex().id("process-output").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        closeOverlay(this.overlay);
      })
      .size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(head)
      .child(body);
  }
}
