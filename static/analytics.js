/**
 * Session analytics: one row per tracked object, with when it arrived, how
 * long it stayed and how sure the model was, plus CSV export.
 * Pure module; times are passed in as epoch milliseconds.
 */

export function csvCell(value) {
  if (value == null) {
    return "";
  }
  let text = String(value);
  // Spreadsheet apps treat a leading =, +, - or @ as a formula.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header, rows) {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function createTrackLog({ max = 500 } = {}) {
  const tracks = new Map();

  function update(detections, now, { source = "", generation = 0 } = {}) {
    for (const detection of detections || []) {
      if (detection.track_id == null) {
        continue;
      }
      const key = `${generation}:${detection.track_id}`;
      let track = tracks.get(key);
      if (!track) {
        track = { key, id: detection.track_id, label: detection.label, source, firstSeen: now, lastSeen: now, frames: 0, maxConfidence: 0 };
        tracks.set(key, track);
      }
      track.lastSeen = now;
      track.frames += 1;
      track.label = detection.label;
      track.maxConfidence = Math.max(track.maxConfidence, Number(detection.confidence) || 0);
    }
    if (tracks.size > max) {
      const oldest = [...tracks.values()].sort((a, b) => a.lastSeen - b.lastSeen).slice(0, tracks.size - max);
      for (const track of oldest) {
        tracks.delete(track.key);
      }
    }
  }

  function list(now, { activeWithinMs = 1500, limit = 50 } = {}) {
    return [...tracks.values()]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, limit)
      .map((track) => ({ ...track, dwellMs: track.lastSeen - track.firstSeen, active: now - track.lastSeen <= activeWithinMs }));
  }

  function summary() {
    const byLabel = {};
    for (const track of tracks.values()) {
      const entry = byLabel[track.label] || { label: track.label, tracks: 0, totalDwellMs: 0 };
      entry.tracks += 1;
      entry.totalDwellMs += track.lastSeen - track.firstSeen;
      byLabel[track.label] = entry;
    }
    return Object.values(byLabel).sort((a, b) => b.tracks - a.tracks || a.label.localeCompare(b.label));
  }

  function csv() {
    const rows = [...tracks.values()]
      .sort((a, b) => a.firstSeen - b.firstSeen)
      .map((track) => [
        track.id,
        track.label,
        track.source,
        new Date(track.firstSeen).toISOString(),
        new Date(track.lastSeen).toISOString(),
        ((track.lastSeen - track.firstSeen) / 1000).toFixed(1),
        track.maxConfidence.toFixed(3),
        track.frames,
      ]);
    return toCsv(["track_id", "label", "source", "first_seen", "last_seen", "dwell_s", "max_confidence", "frames"], rows);
  }

  return {
    update,
    list,
    summary,
    csv,
    clear() {
      tracks.clear();
    },
    get size() {
      return tracks.size;
    },
  };
}

export function formatDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${String(seconds % 60).padStart(2, "0")} s`;
}
