import { useEffect, useState } from "react";
import { api } from "../api/client.js";
import StatBar from "../components/StatBar.jsx";

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [notes, setNotes] = useState([]);
  const [tools, setTools] = useState([]);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const load = () => {
      api.get("/api/system/stats").then(setStats).catch(() => {});
    };
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    api.get("/api/notes?q=").then((n) => setNotes(n.slice(0, 5))).catch(() => {});
    api.get("/api/tools").then(setTools).catch(() => {});
    api.get("/api/commands").then((h) => setHistory(h.slice(0, 5))).catch(() => {});
  }, []);

  return (
    <div>
      <h1 className="page-title">Dashboard</h1>
      <div className="grid">
        <div className="card">
          <div className="card-title">System Stats</div>
          {stats ? (
            <>
              <StatBar label="CPU" percent={stats.cpu_percent} sub={`${stats.cpu_percent}%`} />
              <StatBar
                label="RAM"
                percent={stats.memory_percent}
                sub={`${stats.memory_used_gb} / ${stats.memory_total_gb} GB`}
              />
              <StatBar
                label="Disk"
                percent={stats.disk_percent}
                sub={`${stats.disk_used_gb} / ${stats.disk_total_gb} GB`}
              />
              {stats.gpu?.available ? (
                <>
                  <div className="text-dim" style={{ marginTop: 10, marginBottom: 4 }}>{stats.gpu.name}</div>
                  <StatBar label="GPU" percent={stats.gpu.gpu_percent} sub={`${stats.gpu.gpu_percent}%`} />
                  <StatBar
                    label="VRAM"
                    percent={stats.gpu.memory_percent}
                    sub={`${Math.round(stats.gpu.memory_used_mb)} / ${Math.round(stats.gpu.memory_total_mb)} MB`}
                  />
                  <div className="flex-between text-dim" style={{ marginTop: 4 }}>
                    <span>{stats.gpu.temperature_c}°C</span>
                    <span>{stats.gpu.power_draw_w} W</span>
                  </div>
                </>
              ) : (
                <div className="text-dim" style={{ marginTop: 10 }}>GPU stats unavailable</div>
              )}
            </>
          ) : (
            <div className="text-dim">Loading...</div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Quick Notes</div>
          {notes.length === 0 && <div className="text-dim">No notes yet.</div>}
          {notes.map((n) => (
            <div key={n.id} className="note-list-item">
              <div className="flex-between">
                <strong>{n.pinned ? "📌 " : ""}{n.title}</strong>
              </div>
              <div className="text-dim">{n.content.slice(0, 60)}</div>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="card-title">Tool Status</div>
          {tools.map((t) => (
            <div key={t.id} className="flex-between" style={{ padding: "6px 0" }}>
              <span>{t.emoji} {t.name}</span>
              <span>
                <span className={`status-dot ${t.online ? "status-online" : "status-offline"}`} />
                <span className="text-dim">{t.online ? "online" : "offline"}</span>
              </span>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="card-title">Recent Activity</div>
          {history.length === 0 && <div className="text-dim">No commands run yet.</div>}
          {history.map((h) => (
            <div key={h.id} className="note-list-item">
              <div style={{ fontSize: 12 }}>$ {h.command}</div>
              <div className="text-dim">exit {h.exit_code} · {new Date(h.ran_at).toLocaleString()}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
