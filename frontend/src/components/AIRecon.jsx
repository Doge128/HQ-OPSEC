import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { api } from "../api/client.js";

const TOOLS = [
  { id: "nmap", label: "nmap" },
  { id: "whatweb", label: "whatweb" },
  { id: "whois", label: "whois" },
  { id: "dig", label: "dig" },
];

function getChatSessionId() {
  let id = localStorage.getItem("hq_ai_chat_session");
  if (!id) {
    id = `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem("hq_ai_chat_session", id);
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

export default function AIRecon() {
  const chatSessionId = useRef(getChatSessionId());

  const [target, setTarget] = useState("");
  const [selectedTools, setSelectedTools] = useState({ nmap: true, whatweb: false, whois: false, dig: false });
  const [nmapFlags, setNmapFlags] = useState("-sV");
  const [digType, setDigType] = useState("A");
  const [running, setRunning] = useState(false);
  const [reconError, setReconError] = useState(null);

  const [sessions, setSessions] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [openTools, setOpenTools] = useState({});

  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const chatEndRef = useRef(null);

  const loadSessions = () => {
    api.get("/api/recon/sessions").then(setSessions).catch(() => {});
  };

  const loadHistory = () => {
    api
      .get(`/api/ai/chat/${chatSessionId.current}/history`)
      .then(setMessages)
      .catch(() => {});
  };

  useEffect(() => {
    loadSessions();
    loadHistory();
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

  const sendChat = async () => {
    const text = chatInput.trim();
    if (!text) return;
    setChatInput("");
    setMessages((m) => [...m, { role: "user", content: text, timestamp: new Date().toISOString() }]);
    setThinking(true);
    try {
      const reply = await api.post("/api/ai/chat", { session_id: chatSessionId.current, message: text });
      setMessages((m) => [...m, reply]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", content: `[error: ${e.message}]`, timestamp: new Date().toISOString() }]);
    } finally {
      setThinking(false);
    }
  };

  const analyzeResults = async () => {
    if (!activeSession) return;
    setThinking(true);
    setMessages((m) => [
      ...m,
      { role: "user", content: `Analyze recon session #${activeSession.id} (${activeSession.target})`, timestamp: new Date().toISOString() },
    ]);
    try {
      const reply = await api.post("/api/ai/analyze-recon", {
        recon_session_id: activeSession.id,
        chat_session_id: chatSessionId.current,
      });
      setMessages((m) => [...m, reply]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", content: `[error: ${e.message}]`, timestamp: new Date().toISOString() }]);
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

      <div style={{ display: "grid", gridTemplateColumns: "280px 1fr 360px", gap: 16, alignItems: "start" }}>
        {/* Left: recon controls */}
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

        {/* Center: chat */}
        <div className="card" style={{ display: "flex", flexDirection: "column", height: 640 }}>
          <div className="card-title">Chat</div>
          <div style={{ flex: 1, overflowY: "auto", marginBottom: 10 }}>
            {messages.map((m, i) => (
              <div key={i} style={{ marginBottom: 14 }}>
                <div className="text-dim" style={{ marginBottom: 4 }}>{m.role === "user" ? "You" : "HQ AI"}</div>
                {m.role === "assistant" ? (
                  <ReactMarkdown components={{ code: CodeBlock }}>{m.content}</ReactMarkdown>
                ) : (
                  <div>{m.content}</div>
                )}
              </div>
            ))}
            {thinking && <div className="text-dim">HQ AI is typing...</div>}
            <div ref={chatEndRef} />
          </div>
          <div className="flex">
            <input
              placeholder="Ask the AI about a target, a tool, or recon results..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
            />
            <button className="btn btn-accent" onClick={sendChat} disabled={thinking}>Send</button>
          </div>
        </div>

        {/* Right: results viewer */}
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
