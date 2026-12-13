/**
 * Copilot panel: Grok, ChatGPT, or Claude through the local server.
 * Keys and new replies live in tab memory. Replies stream in and are
 * rendered as a safe Markdown subset. Nothing here touches the outgoing picture.
 */

import { h } from "./core/dom.js";
import { renderMarkdown } from "./markdown.js";
import { readEventStream } from "./sse.js";

export const COPILOT_STORE = "object-detection-copilot";

export const FALLBACK_PROVIDERS = [
  { id: "grok", label: "Grok", vendor: "xAI", model: "grok-4.7", suggestions: ["grok-4.7", "grok-4.6", "grok-4.5"] },
  {
    id: "openai",
    label: "ChatGPT",
    vendor: "OpenAI",
    model: "chat-latest",
    suggestions: ["chat-latest", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra"],
  },
  {
    id: "anthropic",
    label: "Claude",
    vendor: "Anthropic",
    model: "claude-opus-5-5",
    suggestions: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  },
];

const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;

function readStore(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(COPILOT_STORE) || "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

// Never carry old credentials or attachment consent into a new session.
// Remove the legacy entry first so a quota error cannot leave keys behind.
export function migrateCopilot(storage) {
  const saved = readStore(storage);
  const { provider, models, thread } = saved;
  const safe = { provider, models, thread: cleanThread(thread) };
  if (Object.hasOwn(saved, "keys") || Object.hasOwn(saved, "attachFrame") || Object.hasOwn(saved, "useScene")) {
    try {
      storage.removeItem(COPILOT_STORE);
      storage.setItem(COPILOT_STORE, JSON.stringify(safe));
    } catch {
      // If removal was blocked, callers still never reuse the saved secret.
      if (readStore(storage).keys) safe.migrationBlocked = true;
    }
  }
  return safe;
}

function writeStore(storage, patch) {
  try {
    const { models, provider, thread } = readStore(storage);
    storage?.setItem(COPILOT_STORE, JSON.stringify({ models, provider, thread, ...patch }));
  } catch {
    // Storage can be full or blocked; the panel still works for this visit.
  }
}

export function cleanThread(thread) {
  if (!Array.isArray(thread)) {
    return [];
  }
  return thread
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .map((message) => ({
      role: message.role,
      content: String(message.content || "").slice(0, 4000),
      ...(message.image ? { image: true } : {}),
    }))
    .filter((message) => message.content)
    .slice(-30);
}

// Match conversation() on the server, including its 12-turn context window.
// Preview and transport use the same immutable strings, never a second capture.
export function outboundHistory(messages) {
  const turns = [];
  for (const { role, content } of messages.slice(-12)) {
    const clean = content.split(/\r?\n/).map((line) => line.trim().replace(/\s+/g, " ")).join("\n")
      .replace(/\n{3,}/g, "\n\n").trim();
    if (!clean) continue;
    const last = turns.at(-1);
    if (last?.role === role) last.content = Array.from(last.content + "\n" + clean).slice(0, 4000).join("");
    else turns.push({ role, content: Array.from(clean).slice(0, 4000).join("") });
  }
  if (turns[0]?.role === "assistant") turns.shift();
  return turns;
}

function previewRequest({ vendor, model, host, history, question, image, systemPrompt, privacy }) {
  const cancel = h("button", { class: "button button-quiet", type: "button", autofocus: true }, "Cancel");
  const send = h("button", { class: "button button-primary", type: "button" }, image ? "Send this still once" : "Send question");
  const include = h("input", { type: "checkbox" });
  const historyPreview = h("div", { hidden: true },
    ...history.map(({ role, content }) => h("pre", {}, role === "user" ? "You\n" : "Assistant\n", content)));
  include.addEventListener("change", () => { historyPreview.hidden = !include.checked; });
  const dialog = h("dialog", { class: "outbound-preview", "aria-labelledby": "outbound-title" },
    h("h2", { id: "outbound-title" }, "Review before sending"),
    h("strong", {}, `${vendor} · ${model}`),
    h("p", { class: "note" }, `Your API key and the selected content go through ${host} to ${vendor}. The key is held in this tab until reload.`),
    h("details", {}, h("summary", {}, "System instructions"), h("pre", {}, systemPrompt)),
    history.length ? h("label", { class: "switch" }, include, h("span", {}, `Include ${history.length} previous messages`)) : null,
    historyPreview,
    h("strong", {}, "Current message"),
    h("pre", {}, question.content),
    image ? h("strong", {}, privacy ? "Still with privacy effects" : "Still image") : h("p", { class: "note" }, "No image attached."),
    image ? h("img", { src: image, alt: "Exact still to be sent" }) : null,
    h("div", { class: "offline-actions" }, cancel, send),
  );
  return new Promise((resolve) => {
    // Do not let the console's global shortcuts change the source or provider during review.
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    document.body.append(dialog);
    cancel.addEventListener("click", () => dialog.close());
    send.addEventListener("click", () => dialog.close("send"));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "send" ? [...(include.checked ? history : []), question] : null);
    }, { once: true });
    dialog.showModal();
  });
}

export function createCopilot({
  els, storage, apiUrl, toast, getSceneSummary, getFrameDataUrl, serverAvailable, isPrivacyEnabled = () => false,
}) {
  const store = migrateCopilot(storage);
  let systemPrompt = "";
  let reviewing = false;
  const keys = new Map();
  let providers = FALLBACK_PROVIDERS;
  let provider = providers.some((item) => item.id === store.provider) ? store.provider : "grok";
  let messages = cleanThread(store.thread);
  let controller = null;
  let listener = null;
  let renderQueued = false;

  const spec = () => providers.find((item) => item.id === provider) || providers[0];

  function saveModels(patch) {
    const models = { ...(readStore(storage).models || {}), ...patch };
    store.models = models;
    writeStore(storage, { models });
  }

  function currentModel() {
    const typed = els.copilotModel.value.trim();
    return typed || spec().model;
  }

  function setStatus(text, tone = "") {
    els.copilotStatus.textContent = text;
    if (tone) {
      els.copilotStatus.dataset.tone = tone;
    } else {
      delete els.copilotStatus.dataset.tone;
    }
  }

  function selectProvider(id, { remember = true } = {}) {
    if (!providers.some((item) => item.id === id)) {
      return;
    }
    if (remember) {
      keys.set(provider, els.copilotKey.value.trim());
    }
    provider = id;
    writeStore(storage, { provider });
    for (const button of els.providerButtons) {
      button.setAttribute("aria-checked", button.dataset.provider === id ? "true" : "false");
      button.tabIndex = button.dataset.provider === id ? 0 : -1;
    }
    const current = spec();
    els.copilotKey.value = keys.get(id) || "";
    els.copilotKey.placeholder = `${current.label} key, held in this tab until reload`;
    els.copilotModel.value = store.models?.[id] || current.model;
    els.copilotModels.replaceChildren(...(current.suggestions || [current.model]).map((model) => h("option", { value: model })));
  }

  function updatePrivacyNote() {
    const labels = els.copilotUseScene.checked;
    const frame = els.copilotAttachFrame.checked;
    const selected = ["your question", labels && "current labels", frame && "one still"].filter(Boolean);
    els.copilotPrivacy.textContent = `Review ${selected.join(", ")} before sending. History is optional. New messages and keys last until reload.`;
  }

  function scheduleRender() {
    if (renderQueued) {
      return;
    }
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderThread();
    });
  }

  function renderThread() {
    const thread = els.copilotThread;
    const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    if (!messages.length) {
      thread.replaceChildren(
        h(
          "p",
          { class: "thread-empty" },
          serverAvailable()
            ? "Ask what is on the desk, how to frame a shot, or what the diary means."
            : "The copilot needs the local server: run python -m app, then open http://127.0.0.1:8000. Detection on this page still works without it.",
        ),
      );
      return;
    }
    thread.replaceChildren(
      ...messages.map((message, index) => {
        const isUser = message.role === "user";
        const body = h("div", { class: "message-body" });
        if (isUser) {
          body.textContent = message.content;
        } else {
          body.append(renderMarkdown(message.content || ""));
        }
        const parts = [h("span", { class: "message-who" }, isUser ? "You" : message.label || spec().label), body];
        if (isUser && message.image) {
          parts.push(h("span", { class: "message-note" }, "Sent with a still of the picture"));
        }
        if (!isUser && message.note) {
          parts.push(h("span", { class: "message-note" }, message.note));
        }
        if (!isUser && !message.streaming && message.content) {
          parts.push(
            h(
              "div",
              { class: "message-tools" },
              h("button", { type: "button", onClick: () => copyMessage(index) }, "Copy"),
            ),
          );
        }
        return h(
          "div",
          { class: `message ${isUser ? "message-user" : "message-assistant"}${message.streaming ? " is-streaming" : ""}` },
          ...parts,
        );
      }),
    );
    if (nearBottom) {
      thread.scrollTop = thread.scrollHeight;
    }
  }

  async function copyMessage(index) {
    try {
      await navigator.clipboard.writeText(messages[index]?.content || "");
      toast.ok("Reply copied");
    } catch {
      toast.error("The browser blocked the clipboard.");
    }
  }

  function setBusy(busy) {
    els.copilotAsk.textContent = busy ? "Stop" : "Ask";
    els.copilotAsk.dataset.state = busy ? "stop" : "";
    // While a reply streams in, screen readers wait for the finished message instead of re-reading the thread.
    els.copilotThread.setAttribute("aria-busy", busy ? "true" : "false");
  }

  async function ask() {
    if (reviewing) return;
    if (controller) {
      controller.abort();
      return;
    }
    const question = els.copilotInput.value.trim();
    const apiKey = els.copilotKey.value.trim();
    const model = currentModel();
    if (!serverAvailable()) {
      setStatus("The copilot needs the local server. Run python -m app and open http://127.0.0.1:8000.", "warn");
      return;
    }
    if (!question) {
      setStatus("Type a question, or press Listen and speak it.");
      els.copilotInput.focus();
      return;
    }
    if (!apiKey) {
      setStatus(`Add a ${spec().label} API key first. It lasts until reload.`, "warn");
      els.copilotKey.focus();
      return;
    }
    if (!MODEL_PATTERN.test(model)) {
      setStatus("That model name has characters the providers do not use.", "warn");
      els.copilotModel.focus();
      return;
    }
    keys.set(provider, apiKey);
    saveModels({ [provider]: model });

    let content = question;
    if (els.copilotUseScene.checked) {
      content = `${question}\n\nLabels in frame: ${getSceneSummary()}.`;
    }
    const privacy = isPrivacyEnabled();
    let image = null;
    if (els.copilotAttachFrame.checked) {
      els.copilotAttachFrame.checked = false;
      updatePrivacyNote();
      image = getFrameDataUrl();
      if (!image) {
        setStatus(privacy ? "A privacy-safe still is unavailable. Send text only." : "No still available. Start a source first.", "warn");
        return;
      }
    }
    if (Array.from(content).length > 4000) {
      setStatus("Shorten the question so it fits with the labels.", "warn");
      return;
    }
    if (!systemPrompt) {
      setStatus("Provider instructions unavailable. Reload the local server before sending.", "warn");
      return;
    }
    const questionTurn = outboundHistory([{ role: "user", content }])[0];
    const historyPreview = outboundHistory(messages.filter((message) => message.content).slice(-11));
    // A previous unanswered question would otherwise be merged with the new question.
    if (historyPreview.at(-1)?.role === "user") historyPreview.pop();
    const endpoint = new URL(apiUrl("api/copilot/stream"), document.baseURI);
    const target = spec();
    reviewing = true;
    let history;
    try {
      history = await previewRequest({
        vendor: target.vendor, model, host: endpoint.host, history: historyPreview,
        question: questionTurn, image, systemPrompt, privacy,
      });
    } finally {
      reviewing = false;
    }
    if (!history || (image && privacy !== isPrivacyEnabled())) {
      setStatus("Nothing sent. Review again to continue.");
      return;
    }

    const userMessage = { role: "user", content, ...(image ? { image: true } : {}) };
    const reply = { role: "assistant", content: "", streaming: true, label: spec().label };
    messages.push(userMessage, reply);
    els.copilotInput.value = "";
    renderThread();
    els.copilotThread.scrollTop = els.copilotThread.scrollHeight;
    setStatus(`Asking ${spec().label}…`);
    setBusy(true);
    controller = new AbortController();
    let failure = "";
    let stopReason = "";
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ provider: target.id, apiKey, model, messages: history, ...(image ? { image } : {}) }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => ({}));
        failure = payload.detail || `The server answered ${response.status}.`;
      } else {
        await readEventStream(
          response,
          ({ event, data }) => {
            let payload = {};
            try {
              payload = JSON.parse(data);
            } catch {
              return;
            }
            if (event === "delta" && typeof payload.text === "string") {
              reply.content += payload.text;
              scheduleRender();
            } else if (event === "done") {
              stopReason = payload.stop_reason || "";
              if (payload.label) {
                reply.label = payload.label;
              }
            } else if (event === "error") {
              failure = payload.message || "The provider could not answer.";
            }
          },
          { signal: controller.signal },
        );
      }
    } catch (error) {
      if (error?.name === "AbortError") {
        failure = reply.content ? "" : "Stopped.";
        reply.note = "Stopped early.";
      } else {
        failure = "Could not reach the local server. Is python -m app still running?";
      }
    } finally {
      controller = null;
      setBusy(false);
    }

    reply.streaming = false;
    if (stopReason === "refusal") {
      reply.note = `${reply.label} declined to answer this one.`;
      if (!reply.content) {
        reply.content = "No answer for this one.";
      }
    } else if (stopReason === "max_tokens" || stopReason === "length") {
      reply.note = "The reply hit its length limit.";
    }
    if (failure && !reply.content) {
      messages = messages.filter((message) => message !== reply);
      setStatus(failure, "warn");
      if (failure !== "Stopped.") {
        toast.error(failure);
      }
    } else if (failure) {
      reply.note = failure;
      setStatus(failure, "warn");
    } else {
      setStatus(`${reply.label} answered. Replies stay in this panel.`);
    }
    renderThread();
  }

  function clear() {
    if (controller) {
      controller.abort();
    }
    messages = [];
    writeStore(storage, { thread: [] });
    renderThread();
    setStatus("Thread cleared.");
  }

  function forgetKey() {
    els.copilotKey.value = "";
    keys.delete(provider);
    toast.ok(`${spec().label} key removed from this browser`);
  }

  function listen() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setStatus("This browser has no speech recognition. Type the question instead.");
      return;
    }
    if (listener) {
      listener.stop();
      return;
    }
    const recognizer = new Recognition();
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.onresult = (event) => {
      let text = "";
      for (let index = 0; index < event.results.length; index += 1) {
        text += event.results[index][0].transcript;
      }
      els.copilotInput.value = text.trim().slice(0, 4000);
    };
    const finish = () => {
      if (listener === recognizer) {
        listener = null;
        els.copilotListen.textContent = "Listen";
      }
    };
    recognizer.onerror = () => {
      setStatus("Listening stopped. Check the microphone permission.");
      finish();
    };
    recognizer.onend = finish;
    listener = recognizer;
    els.copilotListen.textContent = "Stop listening";
    setStatus("Listening. Press Ask when the question looks right.");
    recognizer.start();
  }

  function fillFrom(text) {
    els.copilotInput.value = text;
    els.copilotInput.focus();
    setStatus("The line is in the box. Ask when you are ready.");
  }

  async function loadCatalog() {
    if (!serverAvailable()) {
      renderThread();
      return;
    }
    try {
      const response = await fetch(apiUrl("api/copilot"), { cache: "no-store" });
      if (!response.ok) {
        return;
      }
      const payload = await response.json();
      systemPrompt = String(payload.system_prompt || "");
      if (Array.isArray(payload.providers) && payload.providers.length) {
        providers = payload.providers.map((item) => ({ ...FALLBACK_PROVIDERS.find((f) => f.id === item.id), ...item }));
        selectProvider(provider, { remember: false });
      }
    } catch {
      // Keep the built-in list.
    } finally {
      renderThread();
    }
  }

  // Wire up.
  for (const button of els.providerButtons) {
    button.addEventListener("click", () => selectProvider(button.dataset.provider));
  }
  els.providerGroup.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
      return;
    }
    event.preventDefault();
    const ids = els.providerButtons.map((button) => button.dataset.provider);
    const next = ids[(ids.indexOf(provider) + (event.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
    selectProvider(next);
    els.providerButtons.find((button) => button.dataset.provider === next)?.focus();
  });
  els.copilotKey.addEventListener("change", () => keys.set(provider, els.copilotKey.value.trim()));
  els.copilotModel.addEventListener("change", () => saveModels({ [provider]: els.copilotModel.value.trim() }));
  els.copilotUseScene.checked = false;
  els.copilotAttachFrame.checked = false;
  els.copilotUseScene.addEventListener("change", updatePrivacyNote);
  els.copilotAttachFrame.addEventListener("change", updatePrivacyNote);
  els.copilotInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      ask();
    }
  });

  selectProvider(provider, { remember: false });
  if (store.migrationBlocked) setStatus("Could not remove a legacy key. Clear this site's storage.", "warn");
  updatePrivacyNote();
  renderThread();

  return {
    ask,
    clear,
    forgetKey,
    listen,
    fillFrom,
    loadCatalog,
    renderThread,
    get busy() {
      return Boolean(controller);
    },
  };
}
