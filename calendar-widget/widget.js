// Google Calendar, 3 days side by side, each whole from midnight to midnight, with AM and PM.
const DAY = 86400000, HOUR = 3600000, EVERY = 30, AHEAD = 12, BEHIND = 3, CAP = 110, MOST = 12;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?$/.test(when)) return dayAt(+when.slice(0, 4), +when.slice(5, 7), +when.slice(8, 10));
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(typeof when === "number" && when >= 1e9 && when < 4e9 ? when * 1000 : when ?? NaN), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const partsOf = day => { const d = new Date(day * DAY); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, n: d.getUTCDate(), weekday: d.getUTCDay() }; };
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const midnight = day => { const p = partsOf(day); return new Date(p.year, p.month - 1, p.n).getTime(); };
const settingsOf = ctx => ctx.settings ?? Object.fromEntries(Object.entries(widget.settings).map(([key, s]) => [key, s.default]));

const INK = "#E8EAED", GRAY = "#B4B8BD", BLUE = "#A8C7FA", PINK = "#FF9E97", KEY = "#46474B", RULE = "#FFFFFF1C";
// One pair for each calendar, in the order of the calendar list: the edge and the block.
const HUES = [["#A8C7FA", "#34455F"], ["#F9CBA0", "#5C4631"], ["#A8DAB5", "#31503B"], ["#F2B8B5", "#5E3B3A"], ["#D7B8F5", "#4B3A5C"], ["#9ADDE0", "#2C5052"], ["#F3DE8A", "#544B28"]];
const HOST = "https://www.google.com/calendar/event?eid=", LEFT = { maxWidth: "infinity", frameAlign: "leading" }, P = { privacy: true };
const box = (x, y, w, h, ...kids) => ZStack({ align: "topLeading", width: w, height: h, frameAlign: "topLeading", offset: { x, y } }, kids);
const t = (s, font, o = {}) => Text(String(s), { font, color: INK, lineLimit: 1, ...o });

// Calendars that never show, by name.
const SKIP = /^(claude assignment reminders|(my |google )?tasks)$/i;

// Google leaves an empty list out. Another shape is a failure.
const listOf = (d, key, isEmpty) => { if (Array.isArray(d?.[key])) return d[key]; if (d && typeof d === "object" && isEmpty(d)) return []; throw new Error("Google Calendar gave another shape for " + key); };
async function eventsOf(ctx, cals, from, to) {
  let end = to;
  const got = await Promise.allSettled(cals.map(calendarId => connector.call("list_events", { calendarId, startTime: new Date(midnight(from)).toISOString(), endTime: new Date(midnight(to)).toISOString(), timeZone: ctx.timeZone, orderBy: "startTime", pageSize: 100 })));
  if (got.length && got.every(r => r.status === "rejected")) throw got[0].reason;
  const seen = new Set(), all = [];
  got.forEach((r, c) => {
    if (r.status === "rejected") return;
    const raw = listOf(r.value.data, "events", d => d.timeZone && d.events === undefined && !d.nextPageToken);
    for (const e of raw) {
      if (!e || e.status === "cancelled" || e.attendees?.some?.(p => p?.self && p.responseStatus === "declined")) continue;
      const d = !!e.start?.date, a = d ? dayOf(e.start.date) : Date.parse(e.start?.dateTime), b = d ? dayOf(e.end?.date ?? e.start.date) : Date.parse(e.end?.dateTime ?? e.start?.dateTime);
      const id = e.id + "|" + a;   // the same meeting can stand in 2 calendars
      if (!(b >= a) || seen.has(id)) continue;
      seen.add(id);
      all.push({ t: String(e.summary || "Busy").slice(0, 60), c, d, a, b: d ? Math.max(b, a + 1) : b, e: /[?&]eid=([\w-]+)/.exec(e.htmlLink)?.[1] ?? "" });
    }
    if (r.value.data.nextPageToken && raw.length) { const last = raw.at(-1).start; end = Math.min(end, dayOf(last?.date ?? last?.dateTime, ctx.timeZone) || end); }
  });
  const at = e => (e.d ? midnight(e.a) : e.a);
  all.sort((x, y) => at(x) - at(y));
  if (all.length > CAP) end = Math.min(end, dayOf(at(all[CAP]), ctx.timeZone));
  return { from, to: Math.max(end, from + 1), events: all.slice(0, CAP), missing: got.filter(r => r.status === "rejected").length };
}

// Which days show. Days that were paged to stay for an hour, then today comes back.
const spanOf = ctx => (settingsOf(ctx).option === "2 days" ? 2 : 3);
const firstOf = ctx => { const v = ctx.state.view; return v && ctx.now - v.at < HOUR ? v.day : dayOf(ctx.now, ctx.timeZone); };
const holds = (r, day, n) => !!r && day >= r.from && day + n <= r.to;
const rangeOf = (s, day, n) => (holds(s.near, day, n) ? s.near : holds(s.far, day, n) ? s.far : s.near);
const minuteOf = (ms, zone) => { const p = {}; for (const { type, value } of formatOf("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms))) p[type] = +value; return p.hour * 60 + p.minute; };
const clock = m => { const h = Math.floor(m / 60) % 24; return (h % 12 || 12) + (m % 60 ? ":" + String(m % 60).padStart(2, "0") : "") + (h < 12 ? " AM" : " PM"); };   // 390 is "6:30 AM"
const hm = (ms, zone) => clock(minuteOf(ms, zone));
const fromTo = (a, b, zone) => { const x = hm(a, zone), y = hm(b, zone); return (x.slice(-2) === y.slice(-2) && b - a < DAY / 2 ? x.slice(0, -3) : x) + "–" + y; };   // "9–10 AM", "9 AM–1 PM"
const open = (e, node) => (e.e ? Link(HOST + e.e, node) : node);

// The timed events of 1 day as blocks. What overlaps stands side by side, 3 at most, the rest as a count. An iPhone takes 400 nodes, so a day has 12 blocks at most.
function blocksOf(events, day, zone, perMinute, least, most) {
  const items = events.filter(e => !e.d).map(e => { const a = dayOf(e.a, zone), b = dayOf(e.b, zone); if (a > day || b < day) return null;
    const from = a < day ? 0 : minuteOf(e.a, zone), to = b > day ? 1440 : minuteOf(e.b, zone); if (a < day && to === 0) return null;
    const h = Math.max(least, (to - from) * perMinute - 1), y = Math.min(from * perMinute, 1440 * perMinute - h); return { e, y, h }; }).filter(Boolean).sort((p, q) => p.y - q.y || q.h - p.h);
  const out = []; let group = [], floor = -1;
  const close = () => { if (!group.length) return; const lanes = []; for (const i of group) { let l = lanes.findIndex(p => p.y + p.h <= i.y + 2); if (l < 0) l = lanes.length; lanes[l] = i; i.lane = l; }
       // a short block is drawn up to 2 pt too high: the next one lies over that edge
    const n = Math.min(3, lanes.length), over = lanes.length > 3 ? group.filter(i => i.lane >= 2) : [];
    for (const i of group) if (!over.includes(i)) out.push({ ...i, n });
    if (over.length) { const y = Math.min(...over.map(i => i.y)); out.push({ more: over.length, y, h: Math.max(...over.map(i => i.y + i.h)) - y, lane: 2, n }); }
    group = []; };
  for (const i of items) { if (i.y >= floor - 0.01) { close(); floor = -1; } group.push(i); floor = Math.max(floor, i.y + i.h); }
  close(); if (out.length <= most) return out;
  const rest = out.slice(most - 1), y = rest[0].y; return [...out.slice(0, most - 1), { more: rest.reduce((sum, b) => sum + (b.more ?? 1), 0), y, h: Math.max(...rest.map(b => b.y + b.h)) - y, lane: 0, n: 1 }];
}

function grid(ctx, W, H) {
  const s = ctx.state, n = spanOf(ctx), first = firstOf(ctx), today = dayOf(ctx.now, ctx.timeZone), zone = ctx.timeZone, days = Array.from({ length: n }, (_, i) => first + i);
  const events = rangeOf(s, first, n)?.events ?? [], AX = 44, cw = (W - AX) / n;
  const whole = days.map(day => events.filter(e => e.d && e.a <= day && e.b > day)), any = days.some((day, i) => whole[i].length || events.some(e => !e.d && dayOf(e.a, zone) <= day && dayOf(e.b, zone) >= day));
  const note = any ? null : "No events", lines = Math.min(2, Math.max(note ? 1 : 0, ...whole.map(l => l.length))), strip = lines ? lines * 16 + 2 : 0;
  const G = H - 32 - 3 - 22 - 3 - strip - 12, per = G / 1440;
  const key = (icon, label, action, args) => Button({ action, args }, Icon(icon, { label, font: 17, color: "#D5D8DC", width: 32, height: 32, background: KEY, clip: "circle" }));
  const month = o => sayDay(first, ctx.locale, o), last = days.at(-1), title = partsOf(first).month === partsOf(last).month ? month({ month: "long" }) : month({ month: "short" }) + " – " + sayDay(last, ctx.locale, { month: "short" });
  const head = HStack({ spacing: 8, width: W, height: 32 }, t(title, 20, { weight: "medium", minScale: 0.8, padding: { leading: 4 }, ...LEFT }),
    s.near?.missing ? Icon("warning-circle", { font: 17, color: PINK, label: "A calendar did not load" }) : null,
    first === today ? key("arrow-clockwise", "Refresh", "refresh") : key("calendar", "Back to today", "today"),
    key("caret-left", "Earlier days", "move", { by: -n }), key("caret-right", "Later days", "move", { by: n }),
    Link("https://calendar.google.com/calendar/r/eventedit", Icon("plus", { label: "New event", font: 17, weight: "semibold", color: BLUE, width: 32, height: 32, background: KEY, clip: "circle" })));
  const names = HStack({ spacing: 0, width: W, height: 22, padding: { leading: AX } }, days.map(day => HStack({ spacing: 4, width: cw, height: 22 },
    t(sayDay(day, ctx.locale, { weekday: "short" }).toUpperCase(), 13, { weight: "medium", color: day === today ? BLUE : GRAY }),
    t(partsOf(day).n, 15, { weight: day === today ? "semibold" : "medium", color: day === today ? "#202124" : INK, width: 28, height: 22, background: day === today ? BLUE : "clear", clip: "capsule" }))));
  if (!s.near) return VStack({ align: "leading", spacing: 4, width: W, height: H }, head, names, VStack({ spacing: 8, maxWidth: "infinity", maxHeight: "infinity" }, Icon("calendar", { font: 48, style: "duotone", color: BLUE, fill: "#34455F" }), t(ctx.loadError ? "No calendar now" : "Opening calendar", 17, { weight: "semibold" })));
  // Whole days: 1 bar over all its days, on 2 lines. If a day has more, its second line counts the rest.
  const bar = (e, from, to, k) => box(AX + from * cw + 2, k * 16, (to - from) * cw - 4, 14, HStack({ width: (to - from) * cw - 4, height: 14, padding: { leading: 5, trailing: 9 }, background: HUES[e.c % 7][1], cornerRadius: 4 }, t(e.t, 9, { weight: "semibold", ...LEFT, ...P })));
  const bars = [], tooMany = whole.some(l => l.length > 2), taken = [0, 0];
  for (const e of events.filter(e => e.d && e.b > first && e.a <= last)) { const from = Math.max(0, e.a - first), to = Math.min(n, e.b - first), k = taken.findIndex((end, k) => end <= from && !(tooMany && k)); if (k >= 0) { taken[k] = to; bars.push({ e, from, to, k }); } }
  const strips = [...bars.map(b => bar(b.e, b.from, b.to, b.k)), ...(tooMany ? whole.map((list, i) => { const rest = list.filter(e => !bars.some(b => b.e === e)); return !rest.length ? null : rest.length === 1 ? bar(rest[0], i, i + 1, 1) : box(AX + i * cw + 7, 16, cw - 14, 14, t("+" + rest.length + " more", 9, { weight: "semibold", color: GRAY, ...P })); }) : [])];
  const block = b => { const w = (cw - 4) / b.n - 1, x = 2 + b.lane * (w + 1), one = b.n === 1;
    if (b.more) return box(x, 0, w, b.h, ZStack({ width: w, height: b.h, background: KEY, cornerRadius: 4 }, t("+" + b.more, 9, { weight: "semibold", ...P })));
    const { e } = b, [edge, fill] = HUES[e.c % 7], big = one && b.h >= 27, size = big ? 11 : 9, start = hm(e.a, zone), span = fromTo(e.a, e.b, zone), name = o => t(e.t, size, { weight: "semibold", ...P, ...o });
    const room = w - 12, wide = e.t.length * 5.6, beside = [span, start, start.includes(":") ? start.slice(0, -3) : ""].find(x => x && one && wide + 6 + x.length * 5.7 <= room) ?? "", long = span.length * size * 0.58 > room, two = b.h >= 40, fits = Math.max(...e.t.split(/\s+/).map(x => x.length)) * (big ? 7.4 : 6.6) <= room;
    const words = one && b.h >= 22 ? VStack({ align: "leading", spacing: 0, ...LEFT }, name(), t(long && !two ? start : span, size, { lineLimit: two ? 2 : 1, textAlign: "leading", ...P })) : beside ? HStack({ spacing: 4, ...LEFT }, name(), t(beside, size, { fixedSize: true, ...P })) : name({ ...LEFT, textAlign: "leading", lineLimit: fits ? Math.max(1, Math.min(3, Math.floor(b.h / 10.8))) : 1 });
    return box(x, 0, w, b.h, ZStack({ align: "topLeading", width: w, height: b.h, background: fill, cornerRadius: 4 }, Rectangle({ fill: edge, width: 3, height: b.h, ...P }), HStack({ width: w, height: b.h, frameAlign: b.h < 21 ? "leading" : "topLeading", padding: { leading: 6, trailing: 0, top: big ? 1 : 0 } }, words))); };
  const nowAt = days.indexOf(today), y = minuteOf(ctx.now, zone) * per;
  const lineAt = strip + 5;
  // An hour is about 10 pt high, too low for a finger: so a tap on a day opens that day in Google Calendar.
  const column = (day, i) => { const d = partsOf(day); return box(AX + i * cw, strip, cw, G + 10, Link("https://calendar.google.com/calendar/r/day/" + d.year + "/" + d.month + "/" + d.n, ZStack({ align: "topLeading", width: cw, height: G + 10, frameAlign: "topLeading" },
    Rectangle({ fill: "clear", width: cw, height: G + 10 }), blocksOf(events, day, zone, per, 11, MOST).map(b => box(0, 5 + b.y, cw, b.h, block(b)))))); };
  const table = ZStack({ align: "topLeading", width: W, height: strip + G + 10, frameAlign: "topLeading" }, ZStack({ align: "topLeading", width: W, height: G, frameAlign: "topLeading", offset: { x: 0, y: lineAt } },
    box(AX, 0, W - AX, G, Path({ d: [...Array.from({ length: 9 }, (_, i) => [["M", 0, i / 8], ["L", 1, i / 8]]), ...days.map((_, i) => [["M", i / n, 0], ["L", i / n, 1]])].flat(), stroke: RULE, lineWidth: 1, width: W - AX, height: G })),
    Array.from({ length: 9 }, (_, i) => box(4, i * G / 8 - 7, 36, 14, t(clock(i * 180), 11, { color: GRAY }))),
    // The line runs under the blocks, so that it never strikes out a name. Its dot stays on top.
    nowAt < 0 ? null : box(AX + nowAt * cw, y - 1, cw, 2, Rectangle({ fill: PINK, width: cw, height: 2 }))), days.map(column),
    nowAt < 0 ? null : box(AX + nowAt * cw - 4, lineAt + y - 4, 8, 8, Circle({ fill: PINK, width: 8, height: 8, label: "Now" })), note ? box(AX + 4, 0, W - AX, 14, t(note, 11, { color: GRAY })) : strips);
  return VStack({ align: "leading", spacing: 3, width: W, height: H }, head, names, table);
}

const aheadOf = ctx => { const today = dayOf(ctx.now, ctx.timeZone); return (ctx.state.near?.events ?? []).filter(e => (e.d ? e.b > today : e.b > ctx.now)); };
const nextOf = ctx => { const l = aheadOf(ctx); return l.find(e => !e.d) ?? l[0]; };
const whenOf = (ctx, e, short) => { const zone = ctx.timeZone, today = dayOf(ctx.now, zone), day = Math.max(today, e.d ? e.a : dayOf(e.a, zone)), on = day === today ? "" : sayDay(day, ctx.locale, { weekday: "short" }) + " " + partsOf(day).n + (short ? " " : " · ");
  return e.d ? (day === today ? "Today" : on.replace(" · ", "").trim()) + (short ? "" : ", all day") : e.a <= ctx.now ? "Now to " + hm(e.b, zone) : on + (short ? hm(e.a, zone) : fromTo(e.a, e.b, zone)); };
function agenda(ctx, rowHeight, inset = 4) {
  const rows = aheadOf(ctx).slice(0, ctx.family === "small" || ctx.family === "medium" ? 30 : 12), small = ctx.family === "small";
  if (!rows.length) return VStack({ align: "leading", spacing: 4, maxWidth: "infinity", maxHeight: "infinity", frameAlign: "leading", padding: { horizontal: inset } }, Icon("calendar", { font: 28, color: BLUE }), t(ctx.state.near ? "No events ahead" : ctx.loadError ? "Not loaded" : "Opening", small ? 13 : 17, { weight: "semibold" }));
  return List({ id: "ahead", spacing: 0, padding: { horizontal: inset } }, Header({ height: 32 }, t(small ? "Next" : "Next events", 15, { weight: "semibold", ...LEFT })),
    rows.map(e => open(e, HStack({ spacing: 8, height: rowHeight, ...LEFT }, RoundedRectangle({ radius: 2, fill: HUES[e.c % 7][0], width: 4, height: 32, ...P }),
      small ? VStack({ align: "leading", spacing: 4, ...LEFT }, t(e.t, 13, { weight: "semibold", ...P }), t(whenOf(ctx, e, true), 13, { color: GRAY, ...P }))
        : [t(e.t, 13, { weight: "semibold", lineLimit: 2, textAlign: "leading", ...LEFT, ...P }), t(whenOf(ctx, e, true), 13, { color: GRAY, fixedSize: true, ...P })]))));
}

widget = {
  layout: 2,
  settings: { option: { title: "Days shown", type: "list", choices: ["3 days", "2 days"], default: "3 days" } },
  initialState: { cals: [], near: null, far: null, view: null }, refreshMinutes: EVERY,
  leftOut: { small: ["refresh", "move", "today"], medium: ["refresh", "move", "today"] },
  async load(ctx) {
    const { data } = await connector.call("list_calendars", { pageSize: 50 }), today = dayOf(ctx.now, ctx.timeZone);
    const cals = listOf(data, "calendars", d => !Object.keys(d).length).filter(c => c?.id && !SKIP.test(String(c.summary ?? "").trim())).map(c => c.id).slice(0, 7);   // 8 calls a run
    ctx.state.near = await eventsOf(ctx, cals, today - BEHIND, today + AHEAD); 
    if (cals.join() !== ctx.state.cals.join()) ctx.state.far = ctx.state.view = null;   // days that were loaded from other calendars
    ctx.state.cals = cals;
  },
  timeline(ctx) {
    const at = [30, 60, 120].map(m => ctx.now + m * 60000), v = ctx.state.view;
    at.push(midnight(dayOf(ctx.now, ctx.timeZone) + 1) + 1000); if (v) at.push(v.at + HOUR + 1000);
    const e = nextOf(ctx); if (e && !e.d) at.push(e.a - 600000);
    return [...new Set(at)].filter(x => x > ctx.now).sort((x, y) => x - y).slice(0, 5).map(at => ({ at, state: {} }));
  },
  relevantNow(ctx) { return (ctx.state.near?.events ?? []).some(e => !e.d && ctx.now >= e.a - 600000 && ctx.now < e.a + 600000); },
  actions: {
    async refresh(ctx) { await widget.load(ctx); },
    async today(ctx) { ctx.state.view = null; },
    async move(ctx, args) {
      const n = spanOf(ctx), s = ctx.state, day = firstOf(ctx) + (args?.by ?? n);
      if (s.near && !holds(s.near, day, n) && !holds(s.far, day, n)) s.far = await eventsOf(ctx, s.cals, day - 3, day + 6);
      s.view = day === dayOf(ctx.now, ctx.timeZone) ? null : { day, at: ctx.now };
    },
  },
  lockScreen: {
    circular: ctx => { const e = nextOf(ctx); return VStack({ spacing: 0 }, Icon("calendar", { font: 17 }), Text(e ? (e.d ? "All day" : hm(e.a, ctx.timeZone)) : "None", { font: 13, weight: "semibold", lineLimit: 1, minScale: 0.6, ...P })); },
    rectangular: ctx => { const e = nextOf(ctx); return VStack({ align: "leading", spacing: 0, ...LEFT }, Text(e ? e.t : "No events ahead", { font: 15, weight: "semibold", lineLimit: 2, ...P }), e ? Text(whenOf(ctx, e, true), { font: 15, lineLimit: 1, color: "secondary", ...P }) : null); },
    inline: ctx => { const e = nextOf(ctx); return Text(e ? (e.d ? "" : hm(e.a, ctx.timeZone) + " ") + e.t : "No events ahead", { lineLimit: 1, ...P }); },
  },
  extraWide: ctx => widget.render(ctx),
  render(ctx) {
    const root = { containerBackground: { linear: ["#38383B", "#202124"], from: "top", to: "bottom" }, tint: BLUE, color: INK, maxWidth: "infinity", maxHeight: "infinity" }, W = ctx.width - 32, H = ctx.height - 32;
    if (ctx.family === "small" || ctx.family === "medium") return VStack({ ...root, spacing: 0 }, agenda(ctx, 47));
    if (ctx.family === "extraWide") return HStack({ ...root, spacing: 32, align: "top" }, grid(ctx, (W - 32) / 2, H), VStack({ width: (W - 32) / 2, height: H }, agenda(ctx, 48)));
    if (ctx.family === "extraLarge") return VStack({ ...root, spacing: 12 }, grid(ctx, W, H - 236), VStack({ width: W, height: 224 }, agenda(ctx, 48)));
    return VStack(root, grid(ctx, W, H));
  },
};
