/** WebSocket client for the local FastAPI + YOLOv8 server. */

const CLOSE_REASONS = {
  1008: "The server refused this page's origin. Add it to WS_ALLOWED_ORIGINS.",
  1013: "The server is busy with other tabs. Close one and try again.",
};

function websocketUrl() {
  const url = new URL("ws/detect", document.baseURI);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export function createServerRuntime(handlers = {}) {
  let socket = null;
  let attempt = 0;
  let reconnectTimer = null;
  let pendingFrame = null;

  function clearReconnect() {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function settle() {
    if (pendingFrame) {
      window.clearTimeout(pendingFrame.timer);
      pendingFrame = null;
    }
  }

  function reconnect() {
    settle();
    handlers.onStatus?.("reconnecting");
    reconnectTimer = window.setTimeout(connect, Math.min(8000, 400 * 2 ** attempt));
    attempt += 1;
  }

  function connect() {
    clearReconnect();
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    settle();
    const connection = new WebSocket(websocketUrl());
    socket = connection;
    connection.binaryType = "arraybuffer";
    handlers.onStatus?.("connecting");

    connection.addEventListener("open", () => {
      if (connection !== socket) return;
      attempt = 0;
      handlers.onStatus?.("open");
      handlers.onOpen?.();
    });

    connection.addEventListener("message", (event) => {
      if (connection !== socket) return;
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!payload || typeof payload !== "object") return;
      if (payload.type === "roi_alert_ack") {
        handlers.onRoiAck?.(payload);
        return;
      }
      if (!pendingFrame || !["detections", "throttled", "dropped", "error"].includes(payload.type)) {
        return;
      }
      const frame = pendingFrame;
      if (frame.token && payload.frame_id != null && payload.frame_id !== frame.token.id) return;
      settle();
      if (frame.discard) return;
      if (payload.type === "detections") {
        payload.rtt_ms = Math.round((performance.now() - frame.sentAt) * 10) / 10;
        handlers.onDetections?.(payload, frame.token);
      } else if (payload.type === "error") {
        handlers.onError?.(payload.message || "The server could not process that frame.", payload.code || "");
      }
    });

    connection.addEventListener("close", (event) => {
      if (connection !== socket) return;
      socket = null;
      const reason = CLOSE_REASONS[event.code];
      if (reason) handlers.onError?.(reason, `close_${event.code}`);
      reconnect();
    });
  }

  return {
    connect,
    disconnect() {
      clearReconnect();
      const connection = socket;
      socket = null;
      connection?.close();
      settle();
      handlers.onStatus?.("closed");
    },
    resetTracks() {
      if (pendingFrame) pendingFrame.discard = true;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "reset_tracks" }));
      }
    },
    sendConfig(config) {
      if (socket?.readyState !== WebSocket.OPEN) {
        return;
      }
      socket.send(JSON.stringify({ type: "config", confidence: config.confidence, classes: config.classes }));
    },
    sendRoiAlert() {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "roi_alert" }));
      }
    },
    sendFrame(buffer, token) {
      if (socket?.readyState !== WebSocket.OPEN || pendingFrame) {
        return false;
      }
      const connection = socket;
      if (token) connection.send(JSON.stringify({type:"frame_meta", id:token.id}));
      connection.send(buffer);
      // Older servers may omit the echoed ID. Retire a stalled connection before
      // admitting another frame, so a late reply cannot be drawn over a new source.
      const timer = window.setTimeout(() => {
        if (connection !== socket) return;
        socket = null;
        connection.close();
        reconnect();
      }, 30000);
      pendingFrame = { token, sentAt: performance.now(), discard: false, timer };
      return true;
    },
    get busy() {
      return Boolean(pendingFrame);
    },
    get isOpen() {
      return socket?.readyState === WebSocket.OPEN;
    },
  };
}
