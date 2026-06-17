import { useEffect, useRef, useState } from "react";
import { api, wsUrl } from "../../api/client.js";
import SpectrumChart from "../../components/SpectrumChart.jsx";
import HardwareEventLog from "../../components/HardwareEventLog.jsx";

const PRESETS = [
  { key: "fm", label: "FM (87-108MHz)", low: 87, high: 108 },
  { key: "wifi24", label: "WiFi 2.4GHz", low: 2400, high: 2483 },
  { key: "433", label: "433MHz", low: 433, high: 434 },
  { key: "915", label: "915MHz", low: 902, high: 928 },
];

export default function HackRFPage() {
  const [available, setAvailable] = useState(false);
  const [range, setRange] = useState(PRESETS[0]);
  const [running, setRunning] = useState(false);
  const [points, setPoints] = useState([]);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [captures, setCaptures] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const wsRef = useRef(null);

  useEffect(() => {
    api.get("/api/hackrf/status").then((s) => setAvailable(s.available)).catch(() => setAvailable(false));
    loadCaptures();
    return () => wsRef.current?.close();
  }, []);

  const loadCaptures = () => api.get("/api/hackrf/captures").then(setCaptures).catch(() => {});

  const startSweep = () => {
    if (running) return;
    const ws = new WebSocket(wsUrl(`/api/hackrf/ws/sweep?low_mhz=${range.low}&high_mhz=${range.high}`));
    ws.onopen = () => setRunning(true);
    ws.onmessage = (evt) => {
      const data = JSON.parse(evt.data);
      if (data.points) setPoints(data.points);
    };
    ws.onclose = () => {
      setRunning(false);
      setRefreshKey((k) => k + 1);
    };
    ws.onerror = () => setRunning(false);
    wsRef.current = ws;
  };

  const stopSweep = async () => {
    wsRef.current?.close();
    await api.post("/api/hackrf/sweep/stop", {});
    setRunning(false);
  };

  const saveCapture = async () => {
    if (points.length === 0) return;
    await api.post("/api/hackrf/captures", {
      label: label || "capture",
      freq_low_mhz: range.low,
      freq_high_mhz: range.high,
      notes,
      points,
    });
    setLabel("");
    setNotes("");
    loadCaptures();
  };

  const deleteCapture = async (id) => {
    await api.del(`/api/hackrf/captures/${id}`);
    loadCaptures();
  };

  return (
    <div>
      <div className="flex-between" style={{ marginBottom: 16 }}>
        <h1 className="page-title" style={{ margin: 0 }}>📡 HackRF H4M</h1>
        <span>
          <span className={`status-dot ${available ? "status-online" : "status-offline"}`} />
          {available ? "hackrf_sweep available" : "hackrf_sweep not found"}
        </span>
      </div>

      {!available && (
        <div className="warning-banner">
          hackrf_sweep not found on this system/container. Install hackrf tools and ensure the
          USB device is passed through to the backend container.
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Sweep Controls</div>
        <div className="flex" style={{ marginBottom: 10 }}>
          {PRESETS.map((p) => (
            <button
              key={p.key}
              className={`btn ${range.key === p.key ? "btn-accent" : ""}`}
              onClick={() => setRange(p)}
              disabled={running}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex">
          {!running ? (
            <button className="btn btn-accent" onClick={startSweep} disabled={!available}>Start Sweep</button>
          ) : (
            <button className="btn btn-danger" onClick={stopSweep}>Stop Sweep</button>
          )}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Live Spectrum — {range.label}</div>
        {points.length > 0 ? <SpectrumChart data={points} /> : <div className="text-dim">No data yet. Start a sweep.</div>}
        <div className="flex" style={{ marginTop: 10 }}>
          <input placeholder="capture label" value={label} onChange={(e) => setLabel(e.target.value)} />
          <input placeholder="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <button className="btn" onClick={saveCapture} disabled={points.length === 0}>Save Capture</button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Saved Captures</div>
        {captures.length === 0 && <div className="text-dim">No captures saved yet.</div>}
        {captures.map((c) => (
          <div key={c.id} className="note-list-item flex-between">
            <div>
              <strong>{c.label}</strong>
              <span className="text-dim"> · {c.freq_low_mhz}-{c.freq_high_mhz}MHz · {c.notes}</span>
            </div>
            <div className="flex">
              <span className="text-dim">{new Date(c.created_at).toLocaleString()}</span>
              <button className="btn btn-danger" onClick={() => deleteCapture(c.id)}>x</button>
            </div>
          </div>
        ))}
      </div>

      <HardwareEventLog device="hackrf" refreshKey={refreshKey} />
    </div>
  );
}
