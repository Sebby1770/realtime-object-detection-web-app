import assert from "node:assert/strict";
import test from "node:test";
import { createServerRuntime } from "../static/runtime-server.js";

function setup(t) {
  const sockets = [];
  class Socket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = 0;
    sent = [];

    constructor() {
      super();
      sockets.push(this);
    }

    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    }

    send(message) { this.sent.push(message); }
    close() { this.readyState = 2; }
    receive(data) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) })); }
  }

  const globals = { document: { baseURI: "http://localhost:8000/" }, WebSocket: Socket, window: globalThis };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received = [];
  const statuses = [];
  const runtime = createServerRuntime({
    onStatus: (status) => statuses.push(status),
    onDetections: (payload) => received.push(payload.frame_id),
  });
  runtime.connect();
  sockets[0].open();
  return { runtime, sockets, received, statuses };
}

test("a seek drops the prior reply before admitting another frame on the same connection", (t) => {
  const { runtime, sockets: [socket], received } = setup(t);
  assert.equal(runtime.sendFrame("before seek"), true);
  runtime.resetTracks();
  assert.deepEqual(socket.sent, ["before seek", JSON.stringify({ type: "reset_tracks" })]);
  assert.equal(runtime.sendFrame("too soon"), false);
  socket.receive({ type: "config_ack" });
  assert.equal(runtime.busy, true);
  socket.receive({ type: "detections", frame_id: 1 });
  assert.deepEqual(received, []);
  assert.equal(runtime.sendFrame("after seek"), true);
  socket.receive({ type: "detections", frame_id: 2 });
  assert.deepEqual(received, [2]);
});

test("a stalled reply cannot release or populate a new connection's frame", (t) => {
  const { runtime, sockets, received } = setup(t);
  const old = sockets[0];
  runtime.sendFrame("first");
  t.mock.timers.tick(30000);
  assert.equal(runtime.isOpen, false);
  t.mock.timers.tick(400);
  const next = sockets[1];
  next.open();
  assert.equal(runtime.sendFrame("second"), true);
  old.receive({ type: "detections", frame_id: 123 });
  old.dispatchEvent(new Event("close"));
  assert.equal(runtime.busy, true);
  next.receive({ type: "detections", frame_id: 1 });
  assert.deepEqual(received, [1]);
  t.mock.timers.tick(10000);
  assert.equal(sockets.length, 2);
});

test("late close events after an explicit disconnect do not reconnect the studio", (t) => {
  const { runtime, sockets: [old], statuses } = setup(t);
  runtime.disconnect();
  old.dispatchEvent(new Event("close"));
  t.mock.timers.tick(400);
  assert.deepEqual(statuses, ["connecting", "open", "closed"]);
});

test("a mismatched frame receipt cannot settle a newer capture", (t) => {
  const { runtime, sockets: [socket], received } = setup(t);
  assert.equal(runtime.sendFrame("jpeg", { id: 45, generation: 2 }), true);
  assert.deepEqual(socket.sent, [JSON.stringify({ type: "frame_meta", id: 45 }), "jpeg"]);
  socket.receive({ type: "detections", frame_id: 44 });
  assert.equal(runtime.busy, true);
  socket.receive({ type: "detections", frame_id: 45 });
  assert.deepEqual(received, [45]);
  assert.equal(runtime.busy, false);
});
