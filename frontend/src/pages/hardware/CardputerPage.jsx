import { useEffect, useRef, useState } from "react";
import { api, wsUrl } from "../../api/client.js";
import CodeEditor from "../../components/CodeEditor.jsx";
import HardwareEventLog from "../../components/HardwareEventLog.jsx";

export default function CardputerPage() {
  const [status, setStatus] = useState({ connected: false });
  const [scripts, setScripts] = useState([]);
  const [active, setActive] = useState(null);
  const [monitorLines, setMonitorLines] = useState([]);
  const [monitoring, setMonitoring] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const wsRef = useRef(null);

  const loadStatus = () => api.get("/api/cardputer/status").then(setStatus).catch(() => setStatus({ connected: false }));
  const loadScripts = () => api.get("/api/cardputer/scripts").then(setScripts).catch(() => {});

  useEffect(() => {
    loadStatus();
    loadScripts();
    return () => wsRef.current?.close();
  }, []);

  const newScript = async () => {
    const script = await api.post("/api/cardputer/scripts", { name: "main.py", content: "print('hello from Cardputer')\n" });
    setActive(script);
    loadScripts();
  };

  const saveScript = async () => {
    if (!active) return;
    await api.put(`/api/cardputer/scripts/${active.id}`, { name: active.name, content: active.content });
    loadScripts();
  };

  const deleteScript = async (id) => {
    await api.del(`/api/cardputer/scripts/${id}`);
    if (active?.id === id) setActive(null);
    loadScripts();
  };

  const flashScript = async () => {
    if (!active) return;
    await saveScript();
    try {
      await api.post(`/api/cardputer/scripts/${active.id}/flash`, {});
    } finally {
      setRefreshKey((k) => k + 1);
    }
  };

  const toggleMonitor = () => {
    if (monitoring) {
      wsRef.current?.close();
      setMonitoring(false);
      return;
    }
    setMonitorLines([]);
    const ws = new WebSocket(wsUrl("/api/cardputer/ws/monitor"));
    ws.onopen = () => setMonitoring(true);
    ws.onmessage = (evt) => {
      const data = JSON.parse(evt.data);
      if (data.line !== undefined) {
        setMonitorLines((prev) => [...prev.slice(-300), data.line]);
      } else if (data.error) {
        setMonitorLines((prev) => [...prev, `[error] ${data.error}`]);
      }
    };
    ws.onclose = () => setMonitoring(false);
    ws.onerror = () => setMonitoring(false);
    wsRef.current = ws;
  };

  return (
    <div>
      <div className="flex-between" style={{ marginBottom: 16 }}>
        <h1 className="page-title" style={{ margin: 0 }}>⌨️ Cardputer</h1>
        <div>
          <span className={`status-dot ${status.connected ? "status-online" : "status-offline"}`} />
          {status.connected ? `connected on ${status.port}` : "not connected"}
          <button className="btn" style={{ marginLeft: 10 }} onClick={loadStatus}>Refresh</button>
        </div>
      </div>

      {!status.connected && (
        <div className="warning-banner">
          Cardputer not detected. Expected port: <code>/dev/ttyACM1</code> (set{" "}
          <code>CARDPUTER_PORT</code> env var if different from Flipper's).
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 16 }}>
        <div className="card">
          <div className="card-title">Scripts</div>
          <button className="btn btn-accent" style={{ marginBottom: 10 }} onClick={newScript}>+ New Script</button>
          {scripts.map((s) => (
            <div key={s.id} className="note-list-item flex-between" onClick={() => setActive(s)}>
              <span>{s.name}</span>
              <button className="btn btn-danger" onClick={(e) => { e.stopPropagation(); deleteScript(s.id); }}>x</button>
            </div>
          ))}
          {scripts.length === 0 && <div className="text-dim">No scripts yet.</div>}
        </div>

        <div className="card">
          {active ? (
            <>
              <input
                value={active.name}
                onChange={(e) => setActive({ ...active, name: e.target.value })}
                style={{ marginBottom: 8, maxWidth: 300 }}
              />
              <CodeEditor value={active.content} onChange={(c) => setActive({ ...active, content: c })} language="python" />
              <div className="flex" style={{ marginTop: 10 }}>
                <button className="btn" onClick={saveScript}>Save</button>
                <button className="btn btn-accent" onClick={flashScript} disabled={!status.connected}>Flash to Device</button>
              </div>
            </>
          ) : (
            <div className="text-dim">Select or create a script.</div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="flex-between" style={{ marginBottom: 10 }}>
          <div className="card-title" style={{ margin: 0 }}>Live Output Monitor</div>
          <button className={`btn ${monitoring ? "btn-danger" : "btn-accent"}`} onClick={toggleMonitor}>
            {monitoring ? "Stop" : "Start"} Monitor
          </button>
        </div>
        <div className="terminal">{monitorLines.join("\n") || "(no output)"}</div>
      </div>

      <div style={{ marginTop: 16 }}>
        <HardwareEventLog device="cardputer" refreshKey={refreshKey} />
      </div>
    </div>
  );
}
