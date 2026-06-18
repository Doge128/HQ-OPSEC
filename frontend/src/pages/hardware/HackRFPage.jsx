import { useEffect, useRef, useState } from "react";
import { api, apiUrl } from "../../api/client.js";
import SpectrumChart from "../../components/SpectrumChart.jsx";
import WaterfallChart from "../../components/WaterfallChart.jsx";
import HardwareEventLog from "../../components/HardwareEventLog.jsx";
import "./HackRFPage.css";

const PRESETS = [
  { key: "fm", label: "FM Radio", low: 87.5, high: 108 },
  { key: "adsb", label: "Aircraft ADS-B", low: 1085, high: 1095 },
  { key: "wifi24", label: "WiFi 2.4GHz", low: 2400, high: 2500 },
  { key: "wifi5", label: "WiFi 5GHz", low: 5150, high: 5850 },
  { key: "lora915", label: "LoRa 915MHz", low: 900, high: 930 },
  { key: "ism433", label: "433MHz ISM", low: 420, high: 440 },
  { key: "cellular", label: "Cellular", low: 700, high: 900 },
  { key: "gps_l1", label: "GPS L1", low: 1573, high: 1577 },
  { key: "bluetooth", label: "Bluetooth", low: 2400, high: 2485 },
  { key: "custom", label: "Custom", low: null, high: null },
];

const TABS = [
  { key: "spectrum", label: "Spectrum" },
  { key: "portapack", label: "PortaPack" },
  { key: "flipperbridge", label: "FlipperBridge" },
  { key: "signallog", label: "Signal Log" },
  { key: "diagnostics", label: "Diagnostics" },
];

function StatusBar({ status }) {
  const mode = status?.mode;
  const badgeClass = !status?.connected ? "disconnected" : mode === "portapack" ? "portapack" : "hackrf";
  return (
    <div className="hackrf-status-bar">
      <div className="hackrf-status-item">
        <span className={`status-dot ${status?.connected ? "status-online" : "status-offline"}`} />
        <strong>HackRF H4M</strong> {status?.connected ? "CONNECTED" : "DISCONNECTED"}
      </div>
      <div className="hackrf-status-item">
        Mode: <span className={`mode-badge ${badgeClass}`}>{mode || "—"}</span>
      </div>
      {status?.firmware_version && (
        <div className="hackrf-status-item">Firmware: <strong>{status.firmware_version}</strong></div>
      )}
      <div className="hackrf-status-item">
        Connection: <strong>{status?.port || (mode === "hackrf" ? "USB (libhackrf)" : "—")}</strong>
      </div>
    </div>
  );
}

function SpectrumTab({ onCelebrate }) {
  const [range, setRange] = useState(PRESETS[0]);
  const [customLow, setCustomLow] = useState(420);
  const [customHigh, setCustomHigh] = useState(440);
  const [lnaGain, setLnaGain] = useState(16);
  const [vgaGain, setVgaGain] = useState(20);
  const [amp, setAmp] = useState(false);
  const [running, setRunning] = useState(false);
  const [points, setPoints] = useState([]);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [captures, setCaptures] = useState([]);
  const [sweepError, setSweepError] = useState(null);
  const esRef = useRef(null);

  const loadCaptures = () => api.get("/api/hackrf/captures").then(setCaptures).catch(() => {});

  useEffect(() => {
    loadCaptures();
    return () => esRef.current?.close();
  }, []);

  const activeLow = range.key === "custom" ? customLow : range.low;
  const activeHigh = range.key === "custom" ? customHigh : range.high;

  const startSweep = () => {
    if (running) return;
    setSweepError(null);
    const params = new URLSearchParams({
      low_mhz: activeLow,
      high_mhz: activeHigh,
      lna_gain: lnaGain,
      vga_gain: vgaGain,
      amp: amp ? "true" : "false",
    });
    const es = new EventSource(apiUrl(`/api/hackrf/sweep/stream?${params.toString()}`));
    es.onopen = () => setRunning(true);
    es.onmessage = (evt) => {
      const data = JSON.parse(evt.data);
      if (data.points) setPoints(data.points);
      if (data.error) {
        setSweepError(data.error);
        setRunning(false);
        es.close();
      }
    };
    es.onerror = () => {
      setSweepError((prev) => prev || "Lost connection to the sweep stream (check that the backend is running and reachable).");
      setRunning(false);
      es.close();
    };
    esRef.current = es;
  };

  const stopSweep = async () => {
    esRef.current?.close();
    setRunning(false);
    await api.post("/api/hackrf/sweep/stop", {});
  };

  const saveCapture = async () => {
    if (points.length === 0) return;
    await api.post("/api/hackrf/captures", {
      label: label || "capture",
      freq_low_mhz: activeLow,
      freq_high_mhz: activeHigh,
      notes,
      points,
    });
    setLabel("");
    setNotes("");
    loadCaptures();
    onCelebrate?.();
  };

  const deleteCapture = async (id) => {
    await api.del(`/api/hackrf/captures/${id}`);
    loadCaptures();
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Sweep Controls</div>
        <div className="flex" style={{ marginBottom: 10, flexWrap: "wrap" }}>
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
        {range.key === "custom" && (
          <div className="flex" style={{ marginBottom: 10 }}>
            <input type="number" value={customLow} onChange={(e) => setCustomLow(+e.target.value)} placeholder="low MHz" disabled={running} />
            <input type="number" value={customHigh} onChange={(e) => setCustomHigh(+e.target.value)} placeholder="high MHz" disabled={running} />
          </div>
        )}

        <div className="gain-row">
          <label>LNA gain</label>
          <input type="range" min="0" max="40" step="8" value={lnaGain} onChange={(e) => setLnaGain(+e.target.value)} disabled={running} />
          <span className="gain-value">{lnaGain}dB</span>
        </div>
        <div className="gain-row">
          <label>VGA gain</label>
          <input type="range" min="0" max="62" step="2" value={vgaGain} onChange={(e) => setVgaGain(+e.target.value)} disabled={running} />
          <span className="gain-value">{vgaGain}dB</span>
        </div>
        <label className="flex" style={{ marginBottom: 10, cursor: "pointer" }}>
          <input type="checkbox" style={{ width: "auto" }} checked={amp} onChange={() => setAmp((a) => !a)} disabled={running} />
          <span className="text-dim">RF amp enable</span>
        </label>

        <div className="flex">
          {!running ? (
            <button className="btn btn-accent" onClick={startSweep}>Start Sweep</button>
          ) : (
            <button className="btn btn-danger" onClick={stopSweep}>
              <span className="scanning-dot" style={{ marginRight: 6 }} /> Stop Sweep
            </button>
          )}
        </div>
        {sweepError && (
          <div className="warning-banner" style={{ marginTop: 10 }}>{sweepError}</div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Waterfall — {range.label}</div>
        <WaterfallChart points={points} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Live Spectrum</div>
        {points.length > 0 ? <SpectrumChart data={points} /> : <div className="text-dim">No data yet. Start a sweep.</div>}
        <div className="flex" style={{ marginTop: 10 }}>
          <input placeholder="capture label" value={label} onChange={(e) => setLabel(e.target.value)} />
          <input placeholder="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <button className="btn" onClick={saveCapture} disabled={points.length === 0}>Save Capture</button>
        </div>
      </div>

      <div className="card">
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
    </>
  );
}

function FileBrowser() {
  const [path, setPath] = useState("/");
  const [entries, setEntries] = useState([]);
  const [mounted, setMounted] = useState(false);
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);

  const load = (p) => {
    api.get("/api/hackrf/sdcard/status").then((s) => setMounted(s.mounted));
    api
      .get(`/api/hackrf/sdcard/list?path=${encodeURIComponent(p)}`)
      .then((r) => {
        setEntries(r.entries);
        setError(null);
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => { load(path); }, [path]);

  const initFolders = async () => {
    await api.post("/api/hackrf/sdcard/init-folders", {});
    load(path);
  };

  const navigate = (name) => setPath((p) => `${p.replace(/\/$/, "")}/${name}`);
  const crumbs = path.split("/").filter(Boolean);

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("path", path);
    form.append("file", file);
    await fetch(apiUrl("/api/hackrf/sdcard/upload"), { method: "POST", body: form });
    if (fileInputRef.current) fileInputRef.current.value = "";
    load(path);
  };

  const download = (name) => {
    const full = `${path.replace(/\/$/, "")}/${name}`;
    window.open(apiUrl(`/api/hackrf/sdcard/download?path=${encodeURIComponent(full)}`), "_blank");
  };

  const deleteFile = async (name) => {
    const full = `${path.replace(/\/$/, "")}/${name}`;
    if (!window.confirm(`Delete ${full}?`)) return;
    await api.del(`/api/hackrf/sdcard/file?path=${encodeURIComponent(full)}`);
    load(path);
  };

  if (!mounted) {
    return (
      <div className="text-dim">
        SD card not mounted at the configured path. Enable "SD over USB" mode on the PortaPack, mount the
        resulting block device on the host, and point <code>HACKRF_SD_MOUNT</code> at it (bind-mount it into
        the backend container if running in Docker).
      </div>
    );
  }

  return (
    <div>
      <div className="breadcrumb">
        <span onClick={() => setPath("/")}>/</span>
        {crumbs.map((c, i) => (
          <span key={i} onClick={() => setPath("/" + crumbs.slice(0, i + 1).join("/"))}>
            {c}/
          </span>
        ))}
      </div>
      <div className="flex" style={{ marginBottom: 10 }}>
        <button className="btn" onClick={initFolders}>Create standard folders</button>
        <label className="btn" style={{ cursor: "pointer" }}>
          Upload file
          <input ref={fileInputRef} type="file" style={{ display: "none" }} onChange={upload} />
        </label>
      </div>
      {error && <div className="text-dim" style={{ color: "var(--danger)" }}>{error}</div>}
      {entries.length === 0 && <div className="text-dim">Empty directory.</div>}
      {entries.map((e) => (
        <div key={e.name} className="file-row">
          <span
            className={`file-name ${e.is_dir ? "dir" : "file"}`}
            onClick={() => e.is_dir && navigate(e.name)}
          >
            {e.name}
          </span>
          <div className="flex">
            {!e.is_dir && <span className="text-dim">{e.size}B</span>}
            {!e.is_dir && <button className="btn" onClick={() => download(e.name)}>↓</button>}
            <button className="btn btn-danger" onClick={() => deleteFile(e.name)}>x</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function CaptureFileLog() {
  const [data, setData] = useState({ mounted: false, files: [] });

  const load = () => api.get("/api/hackrf/sdcard/captures").then(setData).catch(() => {});
  useEffect(load, []);

  const saveNote = async (filename, notes) => {
    await api.post("/api/hackrf/sdcard/captures/note", { filename, notes });
    load();
  };

  const deleteFile = async (path) => {
    if (!window.confirm(`Delete ${path}?`)) return;
    await api.del(`/api/hackrf/sdcard/file?path=${encodeURIComponent(path)}`);
    load();
  };

  if (!data.mounted) return <div className="text-dim">SD card not mounted.</div>;
  if (data.files.length === 0) return <div className="text-dim">No .C16/.C8 capture files found.</div>;

  return (
    <div>
      {data.files.map((f) => (
        <div key={f.path} className="note-list-item">
          <div className="flex-between">
            <strong>{f.name}</strong>
            <div className="flex">
              <span className="text-dim">{(f.size / 1024).toFixed(1)}KB</span>
              <button
                className="btn"
                onClick={() => window.open(apiUrl(`/api/hackrf/sdcard/download?path=${encodeURIComponent(f.path)}`), "_blank")}
              >
                ↓
              </button>
              <button className="btn btn-danger" onClick={() => deleteFile(f.path)}>x</button>
            </div>
          </div>
          <input
            placeholder="notes"
            defaultValue={f.notes}
            onBlur={(e) => e.target.value !== f.notes && saveNote(f.name, e.target.value)}
            style={{ marginTop: 6 }}
          />
        </div>
      ))}
    </div>
  );
}

function MayhemAppPanel() {
  const [apps, setApps] = useState([]);
  const [category, setCategory] = useState("all");

  useEffect(() => { api.get("/api/hackrf/mayhem-apps").then(setApps).catch(() => {}); }, []);

  const categories = ["all", "RX", "TX", "Tools"];
  const filtered = category === "all" ? apps : apps.filter((a) => a.category === category);

  return (
    <div>
      <div className="category-filter-row">
        {categories.map((c) => (
          <button key={c} className={`btn ${category === c ? "btn-accent" : ""}`} onClick={() => setCategory(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="mayhem-apps-grid">
        {filtered.map((app) => (
          <div key={app.name} className={`mayhem-app-card ${app.category.toLowerCase()}`}>
            <div className="app-name">{app.name}</div>
            <div className="text-dim" style={{ marginBottom: 4 }}>{app.description}</div>
            <div className="text-dim">📡 {app.freq_range}</div>
            <div className="text-dim">{app.use_case}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PortaPackTab() {
  const [section, setSection] = useState("files");
  return (
    <>
      <div className="flex" style={{ marginBottom: 16 }}>
        <button className={`btn ${section === "files" ? "btn-accent" : ""}`} onClick={() => setSection("files")}>SD Card Files</button>
        <button className={`btn ${section === "captures" ? "btn-accent" : ""}`} onClick={() => setSection("captures")}>Capture Log</button>
        <button className={`btn ${section === "apps" ? "btn-accent" : ""}`} onClick={() => setSection("apps")}>Mayhem Apps</button>
      </div>
      <div className="card">
        {section === "files" && <FileBrowser />}
        {section === "captures" && <CaptureFileLog />}
        {section === "apps" && <MayhemAppPanel />}
      </div>
    </>
  );
}

function FlipperBridgeTab() {
  const [connected, setConnected] = useState(false);
  const [files, setFiles] = useState([]);
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.get("/api/hackrf/flipper-bridge/status").then((s) => setConnected(s.flipper_connected)).catch(() => {});
  }, []);

  const loadFiles = () => {
    setLoading(true);
    api
      .get("/api/hackrf/flipper-bridge/sub-files")
      .then((r) => setFiles(r.files))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  const inspect = (path) => {
    api.get(`/api/hackrf/flipper-bridge/sub-files/info?path=${encodeURIComponent(path)}`).then(setInfo).catch(() => {});
  };

  if (!connected) {
    return (
      <div className="card">
        <div className="text-dim">
          Flipper Zero not connected — plug it in to browse .sub files for bridging to the HackRF.
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-title">Flipper .sub Files</div>
      <button className="btn" onClick={loadFiles} disabled={loading} style={{ marginBottom: 10 }}>
        {loading ? "Scanning..." : "Scan /ext for .sub files"}
      </button>
      {files.map((f) => (
        <div key={f.path} className="note-list-item" onClick={() => inspect(f.path)} style={{ cursor: "pointer" }}>
          {f.path}
        </div>
      ))}
      {info && (
        <div className="terminal" style={{ marginTop: 12 }}>
          <div>Path: {info.path}</div>
          <div>Frequency: {info.frequency_hz ? `${(info.frequency_hz / 1_000_000).toFixed(3)} MHz` : "unknown"}</div>
          <div>Preset: {info.preset || "unknown"}</div>
          <div>Protocol: {info.protocol || "unknown"}</div>
          <div style={{ marginTop: 8, color: "var(--text)" }}>{info.workflow}</div>
        </div>
      )}
    </div>
  );
}

const SIGNAL_TYPES = ["unknown", "adsb", "ism", "replay", "interesting", "ais", "ble", "tpms"];

function SignalLogTab() {
  const [signals, setSignals] = useState([]);
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");
  const [form, setForm] = useState({ frequency_mhz: "", description: "", signal_type: "unknown", strength_db: "", notes: "", tags: "" });

  const load = () => {
    const params = new URLSearchParams({ search, tag });
    api.get(`/api/hackrf/signals?${params.toString()}`).then(setSignals).catch(() => {});
  };

  useEffect(load, [search, tag]);

  const addSignal = async () => {
    if (!form.frequency_mhz) return;
    await api.post("/api/hackrf/signals", {
      ...form,
      frequency_mhz: parseFloat(form.frequency_mhz),
      strength_db: form.strength_db ? parseFloat(form.strength_db) : null,
    });
    setForm({ frequency_mhz: "", description: "", signal_type: "unknown", strength_db: "", notes: "", tags: "" });
    load();
  };

  const deleteSignal = async (id) => {
    await api.del(`/api/hackrf/signals/${id}`);
    load();
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Log a Signal</div>
        <div className="flex" style={{ marginBottom: 8 }}>
          <input placeholder="frequency MHz" value={form.frequency_mhz} onChange={(e) => setForm((f) => ({ ...f, frequency_mhz: e.target.value }))} />
          <input placeholder="strength dB (optional)" value={form.strength_db} onChange={(e) => setForm((f) => ({ ...f, strength_db: e.target.value }))} />
          <select value={form.signal_type} onChange={(e) => setForm((f) => ({ ...f, signal_type: e.target.value }))}>
            {SIGNAL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <input placeholder="description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} style={{ marginBottom: 8 }} />
        <input placeholder="tags (comma-separated, e.g. adsb,interesting)" value={form.tags} onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))} style={{ marginBottom: 8 }} />
        <textarea placeholder="notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} style={{ marginBottom: 8 }} />
        <button className="btn btn-accent" onClick={addSignal}>Add to Log</button>
      </div>

      <div className="card">
        <div className="flex-between" style={{ marginBottom: 10 }}>
          <div className="card-title" style={{ marginBottom: 0 }}>Signal Journal</div>
          <a className="btn" href={apiUrl("/api/hackrf/signals/export")} target="_blank" rel="noreferrer">Export Markdown</a>
        </div>
        <div className="flex" style={{ marginBottom: 10 }}>
          <input placeholder="search description/notes" value={search} onChange={(e) => setSearch(e.target.value)} />
          <input placeholder="filter by tag" value={tag} onChange={(e) => setTag(e.target.value)} />
        </div>
        {signals.length === 0 && <div className="text-dim">No signals logged yet.</div>}
        {signals.map((s) => (
          <div key={s.id} className="note-list-item">
            <div className="flex-between">
              <strong>{s.frequency_mhz} MHz — {s.description || "untitled"}</strong>
              <button className="btn btn-danger" onClick={() => deleteSignal(s.id)}>x</button>
            </div>
            <div className="text-dim">
              {s.signal_type} {s.strength_db != null && `· ${s.strength_db}dB`} · {new Date(s.logged_at).toLocaleString()}
            </div>
            {s.tags && (
              <div style={{ marginTop: 4 }}>
                {s.tags.split(",").filter(Boolean).map((t) => <span key={t} className="tag-pill">#{t.trim()}</span>)}
              </div>
            )}
            {s.notes && <div className="text-dim" style={{ marginTop: 4 }}>{s.notes}</div>}
          </div>
        ))}
      </div>
    </>
  );
}

const COMMON_FIXES = [
  { title: "Device not detected", body: "Check the USB cable (must carry data, not just power), try a different USB port, and confirm the device is in the right mode (HackRF vs PortaPack)." },
  { title: "Permission denied", body: "Add yourself to the dialout group (`sudo usermod -aG dialout $USER`, then log out/in), and install the udev rule below." },
  { title: "In wrong mode", body: "On the PortaPack, use the on-device menu to switch between PortaPack (Mayhem UI) and raw HackRF mode. They can't both be active at once." },
  { title: "hackrf_sweep not found", body: "Install hackrf-tools. Fedora: `sudo dnf install hackrf`. Debian/Ubuntu: `sudo apt install hackrf`." },
  { title: "No signal", body: "Check antenna connection, increase LNA/VGA gain, and double check you're tuned to a frequency with known activity." },
  { title: "Device detected but sweep shows nothing", body: "Classic usbfs_memory_mb issue — hackrf_info only does a tiny control transfer so it still detects the device, but hackrf_sweep's high-bandwidth USB transfers stall on Linux's default 16MB buffer pool. Fix: `sudo sh -c 'echo 1000 > /sys/module/usbcore/parameters/usbfs_memory_mb'` on the HOST (see the automated check above for the permanent fix)." },
];

function DiagnosticsTab() {
  const [diagnosis, setDiagnosis] = useState(null);
  const [udev, setUdev] = useState(null);

  useEffect(() => {
    api.get("/api/hackrf/diagnose").then(setDiagnosis).catch(() => {});
    api.get("/api/hackrf/udev-rule").then(setUdev).catch(() => {});
  }, []);

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Connection Troubleshooter</div>
        {!diagnosis && <div className="text-dim">Running checks...</div>}
        {diagnosis?.checks.map((c) => (
          <div key={c.check} className={`diagnostic-check ${c.passed ? "passed" : "failed"}`}>
            <span className="check-icon">{c.passed ? "✓" : "✗"}</span>
            <div>
              <strong>{c.check}</strong>
              <div className="check-detail">{c.detail}</div>
              {!c.passed && c.fix && <div className="check-fix">Fix: {c.fix}</div>}
            </div>
          </div>
        ))}
        {diagnosis?.container_note && (
          <div className="warning-banner" style={{ marginTop: 10 }}>{diagnosis.container_note}</div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Common Fixes</div>
        {COMMON_FIXES.map((f) => (
          <div key={f.title} className="note-list-item">
            <strong>{f.title}</strong>
            <div className="text-dim">{f.body}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-title">udev Rule Installer</div>
        <div className="text-dim" style={{ marginBottom: 8 }}>
          For safety, the dashboard never runs sudo commands itself. Copy and run these on the HOST:
        </div>
        {udev && (
          <div className="udev-rule-block">
            {udev.install_commands.join("\n")}
          </div>
        )}
        {udev?.note && <div className="text-dim">{udev.note}</div>}
      </div>
    </>
  );
}

export default function HackRFPage() {
  const [status, setStatus] = useState(null);
  const [tab, setTab] = useState("spectrum");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const poll = () => api.get("/api/hackrf/status").then(setStatus).catch(() => setStatus({ connected: false }));
    poll();
    const id = setInterval(poll, 5000);
    return () => clearInterval(id);
  }, []);

  return (
    <div>
      <div className="flex-between" style={{ marginBottom: 16 }}>
        <h1 className="page-title" style={{ margin: 0 }}>📡 HackRF H4M + PortaPack Mayhem</h1>
      </div>

      <StatusBar status={status} />

      {!status?.connected && (
        <div className="warning-banner">
          HackRF/PortaPack not detected. See the Diagnostics tab for troubleshooting.
        </div>
      )}

      <div className="hackrf-tabs">
        {TABS.map((t) => (
          <button key={t.key} className={`hackrf-tab ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "spectrum" && <SpectrumTab onCelebrate={() => setRefreshKey((k) => k + 1)} />}
      {tab === "portapack" && <PortaPackTab />}
      {tab === "flipperbridge" && <FlipperBridgeTab />}
      {tab === "signallog" && <SignalLogTab />}
      {tab === "diagnostics" && <DiagnosticsTab />}

      <div style={{ marginTop: 16 }}>
        <HardwareEventLog device="hackrf" refreshKey={refreshKey} />
      </div>
    </div>
  );
}
