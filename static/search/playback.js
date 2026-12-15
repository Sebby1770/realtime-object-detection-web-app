import { searchPhotos } from "./query.js";

/** Sequence numbers select frames. Only the media clock advances the playlist.
 * The host's seek(seq) pauses the clip before positioning it at that sample. */
export function createPlayback({seek, changed}) {
  let current = null;
  let player = null;
  let events = null;
  let finished = false;

  function publish(snapshot) {
    current = snapshot;
    changed(current);
  }

  function detach() {
    events?.abort();
    events = player = null;
  }

  function pause() {
    const video = player;
    detach();
    video.pause();
    publish({...current, playing:false});
  }

  function clear() {
    if (!current) return;
    const video = player;
    detach();
    video?.pause();
    publish(null);
  }

  function activate(results, query, index = 0) {
    if (!results.length) return clear();
    detach();
    finished = false;
    index = ((index % results.length) + results.length) % results.length;
    seek(results[index].bestSeq);
    publish({results, query, index, playing:false});
  }

  function step(delta) {
    if (current) activate(current.results, current.query, current.index + delta);
  }

  function play(video, index) {
    detach();
    const {results, query} = current;
    finished = false;
    seek(results[index].firstSeq);
    player = video;
    events = new AbortController();
    const {signal} = events;
    // Pause/seeking events from our own jump can arrive after play() starts.
    // A new segment cancels both its predecessor's listeners and late errors.
    let positioning = video.seeking;
    const release = () => {
      if (signal.aborted) return;
      detach();
      publish({...current, playing:false});
    };
    video.addEventListener("seeked", () => { positioning = false; }, {signal});
    video.addEventListener("seeking", () => {
      if (!positioning && video.seeking) release();
    }, {signal});
    video.addEventListener("pause", () => {
      if (video.paused && !video.ended) release();
    }, {signal});
    video.addEventListener("ended", () => tick(video), {signal});
    publish({results, query, index, playing:true});
    if (signal.aborted) return;
    try {
      // Start within the initiating gesture, including after a short seek.
      video.play().catch(release);
    } catch {
      release();
    }
  }

  function toggle(video) {
    if (!current) return;
    if (player) pause();
    else play(video, finished ? 0 : current.index);
  }

  function tick(video) {
    if (!player || player !== video || video.seeking) return false;
    const {results, index} = current;
    if (!video.ended && Math.round(video.currentTime * 1e6) < results[index].endUs) return false;
    if (index + 1 < results.length) {
      play(video, index + 1);
    } else {
      detach();
      finished = true;
      seek(results[index].lastSeq);
      publish({...current, playing:false});
    }
    return true;
  }

  function filter(row) {
    if (!current) return null;
    if (row?.status !== "ok") return [];
    return searchPhotos([row], current.query)[0]?.items ?? [];
  }

  return {activate, clear, step, toggle, tick, filter, get current() { return current; }};
}
