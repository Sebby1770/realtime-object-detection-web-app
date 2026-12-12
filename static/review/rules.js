/**
 * Deterministic class occupancy in source time. No wall clock, tracker, model
 * or DOM. Slot ranges are half-open. Visits end at the last supported point.
 */
const SECOND = 1_000_000;

function kindOf(sample) {
  if (sample.cut || sample.cameraCut) return "cut";
  if (sample.occluded || sample.status === "occluded") return "occluded";
  if (sample.status === "ok" && Array.isArray(sample.detections)) return null;
  return sample.status === "failed" ? "failed" : "missing";
}

// Yield holes as spans, without materializing unscanned slots. A live feed may
// have a dense sequence number but a long pause between presentation times.
function* spans(samples, { sampleHz = 5, total, durationUs, live, finalized }) {
  const step = SECOND / sampleHz;
  let next = 0;
  let previous = -1;
  for (const sample of samples) {
    const { seq, timeUs } = sample;
    if (!Number.isSafeInteger(seq) || seq < next) throw new Error("Samples must be in increasing sequence order.");
    const t = Number.isSafeInteger(timeUs) && timeUs >= 0 ? timeUs : -1;
    const requested = sample.requestedUs ?? Math.round(seq * step);
    if (live && t >= 0) {
      // A live capture belongs to the half-open slot containing its
      // timestamp. A late capture within a slot is still a valid sample.
      const first = previous < 0 ? 0 : Math.floor(previous / step) + 1;
      const slot = Math.floor(t / step);
      if (slot > first) {
        yield { kind: "missing", count: slot - first, startUs: Math.round(first * step), endUs: Math.round(slot * step) };
      }
    } else if (seq > next) {
      yield { kind: "unprocessed", count: seq - next, startUs: Math.round(next * step), endUs: requested };
    } else if (previous >= 0 && t - previous > 1.5 * step) {
      yield { kind: "missing", count: Math.round((t - previous) / step) - 1,
        startUs: Math.round(previous + step), endUs: t };
    }
    const kind = t <= previous ? "failed" : kindOf(sample);
    if (kind) {
      const startUs = live && t >= 0 ? Math.round(Math.floor(t / step) * step) : requested;
      yield { kind, count: 1, startUs, endUs: Math.min(durationUs ?? Infinity, Math.round(startUs + step)) };
    } else {
      yield { sample };
    }
    next = seq + 1;
    previous = Math.max(previous, t);
  }
  // Live sequences count received frames, so use the last actual slot for
  // the tail. The stop time supplies the denominator even if no frame arrived.
  const firstUnseen = live ? (previous < 0 ? 0 : Math.floor(previous / step) + 1) : next;
  if ((!live || finalized) && firstUnseen < total) {
    yield { kind: live ? "missing" : "unprocessed", count: total - firstUnseen, startUs: Math.round(firstUnseen * step),
      endUs: durationUs ?? Math.round(total * step) };
  }
}

function addRange(ranges, { kind, startUs, endUs }) {
  const last = ranges.at(-1);
  if (last && last.kind === kind && startUs <= last.endUs + 1) {
    last.endUs = Math.max(last.endUs, endUs);
  } else {
    ranges.push({ kind, startUs, endUs });
  }
}

export function coverageRanges(samples, options = {}) {
  const ranges = [];
  for (const span of spans(samples, options)) {
    if (span.kind) addRange(ranges, span);
  }
  return ranges;
}

function insideCount(sample, rule, active) {
  const { x, y, width, height } = rule.zone;
  // Contract the entry rectangle and expand the exit rectangle, by up to
  // one percent of the frame. Small zones must remain usable.
  const inset = Math.min(0.01, width / 4, height / 4) * (active ? -1 : 1);
  let count = 0;
  for (const { label, confidence, box } of sample.detections) {
    if (label !== rule.label || !(confidence >= rule.confidence) || !(box?.width > 0 && box.height > 0)) continue;
    const cx = (box.x + box.width / 2) / (sample.width ?? rule.width);
    const cy = (box.y + box.height / 2) / (sample.height ?? rule.height);
    if (cx >= x + inset && cx <= x + width - inset && cy >= y + inset && cy <= y + height - inset) count++;
  }
  return count;
}

export function evaluateRule(samples, rule) {
  const events = [];
  const step = Math.round(SECOND / (rule.sampleHz ?? 5));
  const limit = Math.round(rule.thresholdSec * SECOND);
  let candidate = null;
  let visit = null;
  let clear = null;
  let missing = 0;
  let uncertain = "";
  let leadingGap = null;

  function finish(open) {
    const durationUs = visit.endUs - visit.startUs;
    const exceeds = durationUs > limit;
    if (missing || (visit.gaps.length && Math.abs(durationUs - limit) <= step)) {
      uncertain ||= "A gap leaves the timing uncertain.";
    }
    if (open && (!rule.live || rule.finalized) && !exceeds) uncertain ||= "The recording ends before a confirmed exit.";
    const status = uncertain ? "review" : exceeds ? "match" : "below";
    const reason = uncertain || (exceeds ? "Supported time exceeds the limit."
      : open ? "Still inside the zone." : "Supported time does not exceed the limit.");
    events.push({ ...visit, open, durationUs, status, reason });
    visit = clear = null;
    missing = 0;
    uncertain = "";
  }

  for (const span of spans(samples, rule)) {
    const { sample, kind } = span;
    if (kind) {
      candidate = null;
      if (clear) uncertain ||= "The exit could not be confirmed before a gap.";
      clear = null;
      if (!visit) {
        leadingGap = span;
        continue;
      }
      addRange(visit.gaps, span);
      missing += span.count;
      if (kind === "occluded") uncertain ||= "The view was obstructed. Occupancy is unknown.";
      if (kind === "cut") uncertain ||= "A camera cut interrupted the visit.";
      if (kind === "unprocessed") uncertain ||= "Part of this visit has not been scanned.";
      if (missing > 1) uncertain ||= "Multiple samples are missing. Continuity is unknown.";
      continue;
    }
    const count = insideCount(sample, rule, Boolean(visit));
    if (!visit) {
      if (!count) {
        candidate = leadingGap = null;
        continue;
      }
      if (!candidate) {
        candidate = { firstSeq: sample.seq, startUs: sample.timeUs, multiple: count > 1 };
        continue;
      }
      const { firstSeq, startUs, multiple } = candidate;
      visit = { id: `${rule.runId ?? "visit"}/${firstSeq}`, label: rule.label, revision: rule.revision ?? 1,
        firstSeq, startUs, gaps: [] };
      if (multiple) uncertain = "Multiple objects overlap in the zone.";
      if (leadingGap) {
        addRange(visit.gaps, leadingGap);
        uncertain ||= "The start of the visit is obscured or unscanned.";
      }
      candidate = leadingGap = null;
    }
    if (count) {
      if (count > 1) uncertain ||= "Multiple objects overlap in the zone.";
      if (clear) addRange(visit.gaps, { kind: "clear", startUs: clear.timeUs, endUs: sample.timeUs });
      visit.lastSeq = sample.seq;
      visit.endUs = sample.timeUs;
      missing = 0;
      clear = null;
    } else {
      if (missing) uncertain ||= "The exit follows a gap in the observations.";
      if (clear) finish(false);
      else clear = sample;
    }
  }
  if (visit) finish(true);
  return events;
}
