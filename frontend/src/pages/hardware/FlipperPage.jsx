import { useEffect, useRef, useState } from "react";
import { api, wsUrl } from "../../api/client.js";
import CodeEditor from "../../components/CodeEditor.jsx";
import HardwareEventLog from "../../components/HardwareEventLog.jsx";

const FOLDERS = ["/ext/subghz", "/ext/nfc", "/ext/badusb"];
const GPIO_PINS = ["pa7", "pa6", "pa4", "pb3", "pb2", "pc3", "pc1", "pc0"];
const LONG_PRESS_MS = 500;

export default function FlipperPage() {
  const [status, setStatus] = useState({ connected: false });
  const [path, setPath] = useState("/ext/badusb");
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState("");
  const [viewer, setViewer] = useState(null); // { path, content }
  const [badUsbScript, setBadUsbScript] = useState("REM New BadUSB script\nDELAY 1000\nSTRING Hello from HQ\nENTER\n");
  const [badUsbName, setBadUsbName] = useState("hq_script.txt");
  const [refreshKey, setRefreshKey] = useState(0);

  const wsRef = useRef(null);
  const pressStartRef = useRef({});
  const [screenActive, setScreenActive] = useState(false);
  const [screenFrame, setScreenFrame] = useState(null);
  const [screenError, setScreenError] = useState("");
  const [pollInterval, setPollInterval] = useState(0.2);

  const startScreen = () => {
    if (wsRef.current) return;
    setScreenError("");
    const ws = new WebSocket(wsUrl(`/api/flipper/ws/screen?interval=${pollInterval}`));
    ws.onopen = () => setScreenActive(true);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "frame") setScreenFrame(msg.image);
      if (msg.type === "error") setScreenError(msg.message);
    };
    ws.onclose = () => {
      setScreenActive(false);
      wsRef.current = null;
    };
    ws.onerror = () => setScreenError("Screen WebSocket error");
    wsRef.current = ws;
  };

  const stopScreen = () => {
    wsRef.current?.close();
    wsRef.current = null;
    setScreenActive(false);
    setScreenFrame(null);
  };

  const sendWs = (msg) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  };

  const handlePressStart = (key) => {
    if (!screenActive) return;
    pressStartRef.current[key] = Date.now();
    sendWs({ action: "press", key });
  };

  const handlePressEnd = (key) => {
    if (!screenActive || !pressStartRef.current[key]) return;
    const elapsed = Date.now() - pressStartRef.current[key];
    delete pressStartRef.current[key];
    sendWs({ action: "release", key, long: elapsed >= LONG_PRESS_MS });
  };

  const saveSnapshot = () => {
    if (!screenFrame) return;
    const a = document.createElement("a");
    a.href = screenFrame;
    a.download = `flipper-screen-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  useEffect(() => () => wsRef.current?.close(), []);

  const [info, setInfo] = useState(null);
  const [infoError, setInfoError] = useState("");
  const loadInfo = () => {
    setInfoError("");
    api.get("/api/flipper/info").then(setInfo).catch((e) => setInfoError(e.message));
  };

  const [ledColor, setLedColor] = useState("#39ff9d");
  const [backlight, setBacklight] = useState(255);
  const applyLed = async () => {
    const hex = ledColor.replace("#", "");
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    try {
      await api.post(`/api/flipper/led?r=${r}&g=${g}&b=${b}&bl=${backlight}`, {});
    } catch (e) {
      setError(e.message);
    }
  };
  const buzz = async () => {
    try {
      await api.post("/api/flipper/vibro?on=true", {});
      setTimeout(() => api.post("/api/flipper/vibro?on=false", {}), 300);
    } catch (e) {
      setError(e.message);
    }
  };

  const [gpioModes, setGpioModes] = useState({});
  const [gpioReads, setGpioReads] = useState({});
  const setGpioModeFor = async (pin, output) => {
    try {
      await api.post(`/api/flipper/gpio/mode?pin=${pin}&output=${output}`, {});
      setGpioModes((m) => ({ ...m, [pin]: output ? "output" : "input" }));
    } catch (e) {
      setError(e.message);
    }
  };
  const setGpioPin = async (pin, high) => {
    try {
      await api.post(`/api/flipper/gpio/set?pin=${pin}&high=${high}`, {});
    } catch (e) {
      setError(e.message);
    }
  };
  const readGpioPin = async (pin) => {
    try {
      const r = await api.get(`/api/flipper/gpio/read?pin=${pin}`);
      setGpioReads((m) => ({ ...m, [pin]: r.raw }));
    } catch (e) {
      setError(e.message);
    }
  };

  const loadStatus = () => api.get("/api/flipper/status").then(setStatus).catch(() => setStatus({ connected: false }));

  const loadFiles = (p) => {
    setError("");
    api
      .get(`/api/flipper/files?path=${encodeURIComponent(p)}`)
      .then((r) => setEntries(r.entries))
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    loadStatus();
  }, []);

  useEffect(() => {
    if (status.connected) loadInfo();
  }, [status.connected]);

  useEffect(() => {
    if (status.connected) loadFiles(path);
  }, [status.connected, path]);

  const downloadFile = async (name) => {
    const fullPath = `${path}/${name}`;
    try {
      const r = await api.get(`/api/flipper/files/download?path=${encodeURIComponent(fullPath)}`);
      setViewer({ path: fullPath, content: r.content });
    } catch (e) {
      setError(e.message);
    } finally {
      setRefreshKey((k) => k + 1);
    }
  };

  const uploadBadUsb = async () => {
    const fullPath = `/ext/badusb/${badUsbName}`;
    try {
      await api.post("/api/flipper/files/upload", { path: fullPath, content: badUsbScript });
      if (path === "/ext/badusb") loadFiles(path);
    } catch (e) {
      setError(e.message);
    } finally {
      setRefreshKey((k) => k + 1);
    }
  };

  return (
    <div>
      <div className="flex-between" style={{ marginBottom: 16 }}>
        <h1 className="page-title" style={{ margin: 0 }}>🐬 Flipper Zero</h1>
        <div>
          <span className={`status-dot ${status.connected ? "status-online" : "status-offline"}`} />
          {status.connected ? `connected on ${status.port}` : "not connected"}
          <button className="btn" style={{ marginLeft: 10 }} onClick={loadStatus}>Refresh</button>
        </div>
      </div>

      {!status.connected && (
        <div className="warning-banner">
          Flipper not detected. Plug it in over USB and click Refresh. Expected port:{" "}
          <code>/dev/ttyACM0</code> (set <code>FLIPPER_PORT</code> env var if different).
        </div>
      )}
      {error && <div className="warning-banner">{error}</div>}
      {screenError && <div className="warning-banner">{screenError}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Live Screen</div>
        {screenActive && (
          <div className="text-dim" style={{ marginBottom: 8 }}>
            File browser is paused while the live screen session holds the connection.
          </div>
        )}
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          <div>
            <div
              style={{
                width: 128 * 3,
                height: 64 * 3,
                background: "#000",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {screenFrame ? (
                <img src={screenFrame} alt="Flipper screen" style={{ imageRendering: "pixelated" }} />
              ) : (
                <span className="text-dim">{screenActive ? "waiting for frame…" : "screen not active"}</span>
              )}
            </div>
            <div className="flex" style={{ marginTop: 8, gap: 8 }}>
              <button
                className={`btn ${screenActive ? "btn-danger" : "btn-accent"}`}
                onClick={screenActive ? stopScreen : startScreen}
                disabled={!status.connected}
              >
                {screenActive ? "Stop Live View" : "Start Live View"}
              </button>
              <button className="btn" onClick={saveSnapshot} disabled={!screenFrame}>
                📸 Save Snapshot
              </button>
            </div>
            <div className="text-dim" style={{ marginTop: 8 }}>
              Poll interval: {pollInterval.toFixed(2)}s
              <input
                type="range"
                min="0.05"
                max="1"
                step="0.05"
                value={pollInterval}
                disabled={screenActive}
                onChange={(e) => setPollInterval(parseFloat(e.target.value))}
                style={{ display: "block", width: 220 }}
              />
              {screenActive && <span>stop the session to change this</span>}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 60px)", gap: 6, alignContent: "center" }}>
            <div />
            <button
              className="btn"
              disabled={!screenActive}
              onMouseDown={() => handlePressStart("UP")}
              onMouseUp={() => handlePressEnd("UP")}
              onMouseLeave={() => handlePressEnd("UP")}
              onTouchStart={() => handlePressStart("UP")}
              onTouchEnd={() => handlePressEnd("UP")}
            >
              ▲
            </button>
            <div />
            <button
              className="btn"
              disabled={!screenActive}
              onMouseDown={() => handlePressStart("LEFT")}
              onMouseUp={() => handlePressEnd("LEFT")}
              onMouseLeave={() => handlePressEnd("LEFT")}
              onTouchStart={() => handlePressStart("LEFT")}
              onTouchEnd={() => handlePressEnd("LEFT")}
            >
              ◀
            </button>
            <button
              className="btn"
              disabled={!screenActive}
              onMouseDown={() => handlePressStart("OK")}
              onMouseUp={() => handlePressEnd("OK")}
              onMouseLeave={() => handlePressEnd("OK")}
              onTouchStart={() => handlePressStart("OK")}
              onTouchEnd={() => handlePressEnd("OK")}
            >
              OK
            </button>
            <button
              className="btn"
              disabled={!screenActive}
              onMouseDown={() => handlePressStart("RIGHT")}
              onMouseUp={() => handlePressEnd("RIGHT")}
              onMouseLeave={() => handlePressEnd("RIGHT")}
              onTouchStart={() => handlePressStart("RIGHT")}
              onTouchEnd={() => handlePressEnd("RIGHT")}
            >
              ▶
            </button>
            <div />
            <button
              className="btn"
              disabled={!screenActive}
              onMouseDown={() => handlePressStart("DOWN")}
              onMouseUp={() => handlePressEnd("DOWN")}
              onMouseLeave={() => handlePressEnd("DOWN")}
              onTouchStart={() => handlePressStart("DOWN")}
              onTouchEnd={() => handlePressEnd("DOWN")}
            >
              ▼
            </button>
            <div />
            <button
              className="btn"
              style={{ gridColumn: "1 / span 3" }}
              disabled={!screenActive}
              onMouseDown={() => handlePressStart("BACK")}
              onMouseUp={() => handlePressEnd("BACK")}
              onMouseLeave={() => handlePressEnd("BACK")}
              onTouchStart={() => handlePressStart("BACK")}
              onTouchEnd={() => handlePressEnd("BACK")}
            >
              BACK
            </button>
            <div className="text-dim" style={{ gridColumn: "1 / span 3", fontSize: 12 }}>
              Hold ≥{LONG_PRESS_MS}ms for a long press.
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div className="card">
          <div className="card-title">SD Card Browser</div>
          <div className="flex" style={{ marginBottom: 10 }}>
            {FOLDERS.map((f) => (
              <button key={f} className="btn" onClick={() => setPath(f)}>{f.split("/").pop()}</button>
            ))}
            {!FOLDERS.includes(path) && (
              <button
                className="btn"
                onClick={() => setPath(path.split("/").slice(0, -1).join("/") || "/ext")}
              >
                ⬅ Back
              </button>
            )}
          </div>
          <div className="text-dim" style={{ marginBottom: 8 }}>{path}</div>
          {entries.map((e) => (
            <div
              key={e.name}
              className="note-list-item flex-between"
              onClick={() => (e.type === "dir" ? setPath(`${path}/${e.name}`) : downloadFile(e.name))}
            >
              <span>{e.type === "dir" ? "📁" : "📄"} {e.name}</span>
              <span className="text-dim">{e.size != null ? `${e.size}B` : ""}</span>
            </div>
          ))}
          {entries.length === 0 && <div className="text-dim">No entries (or not connected).</div>}
        </div>

        <div className="card">
          <div className="card-title">File Viewer</div>
          {viewer ? (
            <>
              <div className="text-dim" style={{ marginBottom: 8 }}>{viewer.path}</div>
              <pre className="terminal">{viewer.content}</pre>
            </>
          ) : (
            <div className="text-dim">Click a file to view its contents.</div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title">BadUSB Script Editor</div>
        <input
          placeholder="filename.txt"
          value={badUsbName}
          onChange={(e) => setBadUsbName(e.target.value)}
          style={{ marginBottom: 8, maxWidth: 300 }}
        />
        <CodeEditor value={badUsbScript} onChange={setBadUsbScript} language="duckyscript" />
        <button className="btn btn-accent" style={{ marginTop: 8 }} onClick={uploadBadUsb}>
          Upload to /ext/badusb
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 16 }}>
        <div className="card">
          <div className="flex-between">
            <div className="card-title">Device &amp; Power Info</div>
            <button className="btn" onClick={loadInfo} disabled={!status.connected}>Refresh</button>
          </div>
          {infoError && <div className="warning-banner">{infoError}</div>}
          {info ? (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div>
                <div className="text-dim" style={{ marginBottom: 4 }}>Device</div>
                {Object.entries(info.device).map(([k, v]) => (
                  <div key={k} className="flex-between" style={{ fontSize: 13 }}>
                    <span className="text-dim">{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-dim" style={{ marginBottom: 4 }}>Power</div>
                {Object.entries(info.power).map(([k, v]) => (
                  <div key={k} className="flex-between" style={{ fontSize: 13 }}>
                    <span className="text-dim">{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-dim">{status.connected ? "Loading…" : "Not connected."}</div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Notifications</div>
          <button className="btn btn-accent" onClick={buzz} disabled={!status.connected}>
            📳 Buzz
          </button>
          <div style={{ marginTop: 12 }}>
            <label className="text-dim" style={{ display: "block", marginBottom: 4 }}>LED color</label>
            <input type="color" value={ledColor} onChange={(e) => setLedColor(e.target.value)} />
          </div>
          <div style={{ marginTop: 8 }}>
            <label className="text-dim" style={{ display: "block", marginBottom: 4 }}>
              Backlight: {backlight}
            </label>
            <input
              type="range"
              min="0"
              max="255"
              value={backlight}
              onChange={(e) => setBacklight(parseInt(e.target.value, 10))}
              style={{ width: 220 }}
            />
          </div>
          <button className="btn" style={{ marginTop: 8 }} onClick={applyLed} disabled={!status.connected}>
            Apply LED / Backlight
          </button>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title">GPIO</div>
        {GPIO_PINS.map((pin) => (
          <div key={pin} className="flex-between" style={{ padding: "6px 0", borderBottom: "1px solid var(--border, #2a2a2a)" }}>
            <span style={{ width: 50 }}>{pin}</span>
            <div className="flex" style={{ gap: 6 }}>
              <button className="btn" disabled={!status.connected} onClick={() => setGpioModeFor(pin, false)}>
                Input
              </button>
              <button className="btn" disabled={!status.connected} onClick={() => setGpioModeFor(pin, true)}>
                Output
              </button>
              <button
                className="btn"
                disabled={!status.connected || gpioModes[pin] !== "output"}
                onClick={() => setGpioPin(pin, true)}
              >
                High
              </button>
              <button
                className="btn"
                disabled={!status.connected || gpioModes[pin] !== "output"}
                onClick={() => setGpioPin(pin, false)}
              >
                Low
              </button>
              <button className="btn" disabled={!status.connected} onClick={() => readGpioPin(pin)}>
                Read
              </button>
              <span className="text-dim" style={{ minWidth: 80 }}>{gpioReads[pin] || ""}</span>
            </div>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 16 }}>
        <HardwareEventLog device="flipper" refreshKey={refreshKey} />
      </div>
    </div>
  );
}
