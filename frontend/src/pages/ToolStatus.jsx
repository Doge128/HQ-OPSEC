import { useEffect, useState } from "react";
import { api } from "../api/client.js";

export default function ToolStatus() {
  const [tools, setTools] = useState([]);

  const load = () => api.get("/api/tools").then(setTools).catch(() => {});

  useEffect(() => {
    load();
  }, []);

  const toggleOnline = async (tool) => {
    await api.put(`/api/tools/${tool.id}`, { online: !tool.online, touch_last_used: true });
    load();
  };

  const updateNotes = async (tool, notes) => {
    setTools((prev) => prev.map((t) => (t.id === tool.id ? { ...t, notes } : t)));
  };

  const saveNotes = async (tool) => {
    await api.put(`/api/tools/${tool.id}`, { notes: tool.notes });
  };

  return (
    <div>
      <h1 className="page-title">Tool Status Board</h1>
      <div className="grid">
        {tools.map((t) => (
          <div className="card" key={t.id}>
            <div className="flex-between" style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 18 }}>{t.emoji} {t.name}</div>
              <span>
                <span className={`status-dot ${t.online ? "status-online" : "status-offline"}`} />
                <span className="text-dim">{t.online ? "online" : "offline"}</span>
              </span>
            </div>
            <div className="text-dim" style={{ marginBottom: 8 }}>
              Last used: {t.last_used ? new Date(t.last_used).toLocaleString() : "never"}
            </div>
            <textarea
              rows={3}
              value={t.notes}
              placeholder="notes..."
              onChange={(e) => updateNotes(t, e.target.value)}
              onBlur={() => saveNotes(t)}
              style={{ marginBottom: 8 }}
            />
            <button className="btn" onClick={() => toggleOnline(t)}>
              {t.online ? "Mark Offline" : "Mark Online"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
