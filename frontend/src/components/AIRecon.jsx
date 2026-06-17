import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { api } from "../api/client.js";
import REX from "./REX.jsx";
import TypingIndicator from "./TypingIndicator.jsx";
import "./AIRecon.css";

const TOOLS = [
  { id: "nmap", label: "nmap" },
  { id: "whatweb", label: "whatweb" },
  { id: "whois", label: "whois" },
  { id: "dig", label: "dig" },
];

const SESSION_STORAGE_KEY = "hq_ai_chat_session";

function newSessionId() {
  return `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getPersistedSessionId() {
  let id = localStorage.getItem(SESSION_STORAGE_KEY);
  if (!id) {
    id = newSessionId();
    localStorage.setItem(SESSION_STORAGE_KEY, id);
  }
  return id;
}

function CodeBlock({ inline, className, children, ...props }) {
  const [copied, setCopied] = useState(false);
  const text = String(children).replace(/\n$/, "");

  if (inline) {
    return <code className={className} {...props}>{children}</code>;
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // clipboard API unavailable (e.g. non-HTTPS context) — silently no-op
    }
  };

  return (
    <div style={{ position: "relative", marginBottom: 8 }}>
      <button
        className="btn"
        style={{ position: "absolute", top: 4, right: 4, fontSize: 11, padding: "2px 8px" }}
        onClick={copy}
      >
        {copied ? "Copied!" : "Copy"}
      </button>
      <pre className="terminal" style={{ margin: 0, paddingTop: 28 }}>
        <code className={className}>{text}</code>
      </pre>
    </div>
  );
}

function formatTime(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function ChatMessage({ msg }) {
  const [copied, setCopied] = useState(false);
  const isUser = msg.role === "user";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // no-op
    }
  };

  return (
    <div className={`msg-row ${isUser ? "user" : "assistant"}`}>
      <div className={`msg-bubble ${isUser ? "user" : "assistant"}`}>
        <div className="text-dim" style={{ marginBottom: 4 }}>{isUser ? "You" : "HQ AI"}</div>
        {isUser ? (
          <div>{msg.content}</div>
        ) : (
          <ReactMarkdown components={{ code: CodeBlock }}>{msg.content}</ReactMarkdown>
        )}
        <div className="msg-meta">
          <span>{formatTime(msg.timestamp)}</span>
          {!isUser && msg._elapsedMs != null && <span>{(msg._elapsedMs / 1000).toFixed(1)}s</span>}
          {!isUser && (
            <button className="msg-copy-btn" onClick={copy}>{copied ? "Copied!" : "Copy"}</button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AIRecon() {
  const [sessionId, setSessionId] = useState(getPersistedSessionId);
  const [ghostMode, setGhostMode] = useState(false);

  const [target, setTarget] = useState("");
  const [selectedTools, setSelectedTools] = useState({ nmap: true, whatweb: false, whois: false, dig: false });
  const [nmapFlags, setNmapFlags] = useState("-sV");
  const [digType, setDigType] = useState("A");
  const [running, setRunning] = useState(false);
  const [reconError, setReconError] = useState(null);

  const [sessions, setSessions] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [openTools, setOpenTools] = useState({});

  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);

  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [rexState, setRexState] = useState("idle");
  const chatEndRef = useRef(null);

  const loadSessions = () => {
    api.get("/api/recon/sessions").then(setSessions).catch(() => {});
  };

  const loadConversations = () => {
    if (ghostMode) return;
    api.get("/api/ai/conversations").then(setConversations).catch(() => {});
  };

  const loadHistoryFor = (sid) => {
    api
      .get(`/api/ai/chat/${sid}/history`)
      .then(setMessages)
      .catch(() => {});
  };

  useEffect(() => {
    loadSessions();
    loadConversations();
    loadHistoryFor(sessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinking]);

  const toggleTool = (id) => {
    setSelectedTools((s) => ({ ...s, [id]: !s[id] }));
  };

  const runRecon = async () => {
    if (!target.trim()) return;
    setRunning(true);
    setReconError(null);
    try {
      const tools = TOOLS.filter((t) => selectedTools[t.id]).map((t) => t.id);
      const session = await api.post("/api/recon/run", {
        target: target.trim(),
        tools,
        nmap_flags: nmapFlags,
        dig_record_type: digType,
      });
      setActiveSession(session);
      setOpenTools({});
      loadSessions();
    } catch (e) {
      setReconError(e.message);
    } finally {
      setRunning(false);
    }
  };

  const startNewChat = () => {
    const fresh = newSessionId();
    if (!ghostMode) localStorage.setItem(SESSION_STORAGE_KEY, fresh);
    setSessionId(fresh);
    setMessages([]);
    setActiveConversationId(null);
  };

  const loadConversation = (convo) => {
    if (ghostMode) setGhostMode(false);
    setSessionId(convo.session_id);
    setActiveConversationId(convo.id);
    loadHistoryFor(convo.session_id);
  };

  const deleteConversation = async (convo, e) => {
    e.stopPropagation();
    if (!window.confirm(`Delete conversation "${convo.title}"? This can't be undone.`)) return;
    try {
      await api.del(`/api/ai/conversations/${convo.id}`);
      if (convo.id === activeConversationId) startNewChat();
      loadConversations();
    } catch (err) {
      window.alert(`Failed to delete: ${err.message}`);
    }
  };

  const toggleGhostMode = () => {
    if (!ghostMode) {
      // Entering ghost mode: throwaway session id, never persisted, fresh slate.
      setGhostMode(true);
      setSessionId(newSessionId());
      setMessages([]);
      setActiveConversationId(null);
    } else {
      // Leaving ghost mode: go back to the real persisted conversation.
      setGhostMode(false);
      const persisted = getPersistedSessionId();
      setSessionId(persisted);
      loadHistoryFor(persisted);
      loadConversations();
    }
  };

  const afterAssistantReply = (ok) => {
    setRexState(ok ? "celebrate" : "error");
    if (!ghostMode) loadConversations();
  };

  const sendChat = async () => {
    const text = chatInput.trim();
    if (!text) return;
    setChatInput("");
    setMessages((m) => [...m, { role: "user", content: text, timestamp: new Date().toISOString() }]);
    setThinking(true);
    setRexState("thinking");
    const startedAt = Date.now();
    try {
      const reply = await api.post("/api/ai/chat", { session_id: sessionId, message: text });
      setMessages((m) => [...m, { ...reply, _elapsedMs: Date.now() - startedAt }]);
      afterAssistantReply(true);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", content: `[error: ${e.message}]`, timestamp: new Date().toISOString() }]);
      afterAssistantReply(false);
    } finally {
      setThinking(false);
    }
  };

  const analyzeResults = async () => {
    if (!activeSession) return;
    setThinking(true);
    setRexState("thinking");
    setMessages((m) => [
      ...m,
      { role: "user", content: `Analyze recon session #${activeSession.id} (${activeSession.target})`, timestamp: new Date().toISOString() },
    ]);
    const startedAt = Date.now();
    try {
      const reply = await api.post("/api/ai/analyze-recon", {
        recon_session_id: activeSession.id,
        chat_session_id: sessionId,
      });
      setMessages((m) => [...m, { ...reply, _elapsedMs: Date.now() - startedAt }]);
      afterAssistantReply(true);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", content: `[error: ${e.message}]`, timestamp: new Date().toISOString() }]);
      afterAssistantReply(false);
    } finally {
      setThinking(false);
    }
  };

  return (
    <div>
      <h1 className="page-title">AI Recon Assistant</h1>
      <div className="warning-banner">
        ⚠️ Only target systems you own or have explicit written permission to test.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "260px 200px 1fr 340px", gap: 16, alignItems: "start" }}>
        {/* Recon controls */}
        <div className="card">
          <div className="card-title">Run Recon</div>
          <input
            placeholder="Target (IP, domain, CIDR...)"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            style={{ marginBottom: 10 }}
          />
          <div style={{ marginBottom: 10 }}>
            {TOOLS.map((t) => (
              <label key={t.id} className="flex" style={{ marginBottom: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  style={{ width: "auto" }}
                  checked={!!selectedTools[t.id]}
                  onChange={() => toggleTool(t.id)}
                />
                <span>{t.label}</span>
              </label>
            ))}
          </div>
          {selectedTools.nmap && (
            <input
              placeholder="nmap flags"
              value={nmapFlags}
              onChange={(e) => setNmapFlags(e.target.value)}
              style={{ marginBottom: 10 }}
            />
          )}
          {selectedTools.dig && (
            <input
              placeholder="dig record type (A, MX, TXT...)"
              value={digType}
              onChange={(e) => setDigType(e.target.value)}
              style={{ marginBottom: 10 }}
            />
          )}
          <button className="btn btn-accent" onClick={runRecon} disabled={running} style={{ width: "100%" }}>
            {running ? "Running..." : "Run Recon"}
          </button>
          {reconError && <div className="text-dim" style={{ color: "var(--danger)", marginTop: 8 }}>{reconError}</div>}

          <div className="card-title" style={{ marginTop: 18 }}>Past Sessions</div>
          <div style={{ maxHeight: 240, overflowY: "auto" }}>
            {sessions.map((s) => (
              <div
                key={s.id}
                className="note-list-item"
                onClick={() => { setActiveSession(s); setOpenTools({}); }}
              >
                <strong>#{s.id} {s.target}</strong>
                <div className="text-dim">{s.tools_used}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Chat history sidebar */}
        <div className="card">
          <div className="flex-between" style={{ marginBottom: 10 }}>
            <div className="card-title" style={{ marginBottom: 0 }}>Chats</div>
            <button className="btn" style={{ fontSize: 11, padding: "2px 8px" }} onClick={startNewChat}>
              + New
            </button>
          </div>
          {ghostMode && (
            <div className="text-dim" style={{ marginBottom: 8 }}>History disabled in Ghost Mode.</div>
          )}
          <div className="chat-history-list">
            {!ghostMode && conversations.length === 0 && (
              <div className="text-dim">No saved chats yet.</div>
            )}
            {!ghostMode && conversations.map((c) => (
              <div
                key={c.id}
                className={`chat-history-item ${c.id === activeConversationId ? "active" : ""}`}
                onClick={() => loadConversation(c)}
              >
                <div className="chat-history-title">{c.title}</div>
                <div className="text-dim" style={{ fontSize: 10 }}>{formatTime(c.created_at)}</div>
                <button className="chat-history-delete" onClick={(e) => deleteConversation(c, e)}>✕</button>
              </div>
            ))}
          </div>
        </div>

        {/* Chat */}
        <div className="card chat-panel" style={{ display: "flex", flexDirection: "column", height: 640 }}>
          <div className="chat-scanlines" />
          <div className="chat-header">
            <div className="chat-header-left">
              <REX state={rexState} ghost={ghostMode} onAnimEnd={() => setRexState("idle")} />
              <div className="card-title" style={{ marginBottom: 0 }}>Chat</div>
              {ghostMode && <span className="ghost-badge">👻 Ghost Mode</span>}
            </div>
            <button
              className={`btn ghost-toggle ${ghostMode ? "active" : ""}`}
              onClick={toggleGhostMode}
              title="Ghost Mode: don't save this conversation"
            >
              👻
            </button>
          </div>
          <div style={{ flex: 1, overflowY: "auto", marginBottom: 10, position: "relative", zIndex: 1 }}>
            {messages.map((m, i) => <ChatMessage key={i} msg={m} />)}
            {thinking && <TypingIndicator />}
            <div ref={chatEndRef} />
          </div>
          <div className="flex chat-input-row" style={{ position: "relative", zIndex: 1 }}>
            <input
              placeholder="Ask the AI about a target, a tool, or recon results..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
            />
            <button className="btn btn-accent" onClick={sendChat} disabled={thinking}>Send</button>
          </div>
        </div>

        {/* Results viewer */}
        <div className="card">
          <div className="flex-between">
            <div className="card-title">Recon Results</div>
            {activeSession && (
              <button className="btn" onClick={analyzeResults} disabled={thinking}>Analyze Results</button>
            )}
          </div>
          {!activeSession ? (
            <div className="text-dim">Run recon or select a past session.</div>
          ) : (
            <>
              <div className="text-dim" style={{ marginBottom: 10 }}>
                #{activeSession.id} — {activeSession.target}
              </div>
              {(activeSession.results || []).map((r) => (
                <div key={r.id} style={{ marginBottom: 8 }}>
                  <div
                    className="flex-between"
                    style={{ cursor: "pointer", padding: "6px 0", borderBottom: "1px solid var(--border)" }}
                    onClick={() => setOpenTools((o) => ({ ...o, [r.id]: !o[r.id] }))}
                  >
                    <strong>{r.tool}</strong>
                    <span className="text-dim">exit {r.exit_code} {openTools[r.id] ? "▲" : "▼"}</span>
                  </div>
                  {openTools[r.id] && (
                    <pre className="terminal" style={{ marginTop: 6 }}>{r.raw_output}</pre>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
