import { useEffect, useRef, useState } from "react";
import { api, apiUrl } from "../../api/client.js";
import CodeEditor from "../../components/CodeEditor.jsx";
import HardwareEventLog from "../../components/HardwareEventLog.jsx";
import "./HackRFPage.css";
import "./CardputerPage.css";

const TABS = [
  { key: "terminal", label: "Terminal" },
  { key: "scripts", label: "Scripts" },
  { key: "flash", label: "Flash" },
  { key: "guide", label: "Firmware Guide" },
  { key: "wardriving", label: "Wardriving" },
  { key: "diagnostics", label: "Diagnostics" },
];

function StatusBar({ status }) {
  return (
    <div className="hackrf-status-bar">
      <div className="hackrf-status-item">
        <span className={`status-dot ${status?.connected ? "status-online" : "status-offline"}`} />
        <strong>Cardputer 1.1</strong> {status?.connected ? "CONNECTED" : "DISCONNECTED"}
      </div>
      <div className="hackrf-status-item">
        Firmware: <span className="mode-badge hackrf">{status?.firmware || "unknown"}</span>
      </div>
      <div className="hackrf-status-item">
        Port: <strong>{status?.port || "—"}</strong>
      </div>
      {status?.baud && (
        <div className="hackrf-status-item">Baud: <strong>{status.baud}</strong></div>
      )}
    </div>
  );
}

// ---------------- Terminal Tab ----------------

function TerminalTab() {
  const [lines, setLines] = useState([]); // {text, ts}
  const [input, setInput] = useState("");
  const [streamError, setStreamError] = useState(null);
  const esRef = useRef(null);
  const outputRef = useRef(null);

  const appendLine = (text) => {
    setLines((prev) => [...prev, { text, ts: new Date().toISOString() }]);
  };

  useEffect(() => {
    api
      .get("/api/cardputer/terminal/history?limit=500")
      .then((history) => {
        setLines(
          (history || []).map((h) => ({
            text: `${h.direction === "sent" ? ">" : "<"} ${h.content}`,
            ts: h.timestamp,
          }))
        );
      })
      .catch(() => {});

    const es = new EventSource(apiUrl("/api/cardputer/terminal/stream"));
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.line !== undefined) appendLine(data.line);
        else if (data.error) setStreamError(data.error);
      } catch {
        appendLine(evt.data);
      }
    };
    es.onerror = () => {
      setStreamError((prev) => prev || "Lost connection to the terminal stream (check that the backend is running and the Cardputer is connected).");
    };
    esRef.current = es;

    return () => es.close();
  }, []);

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [lines]);

  const send = async () => {
    if (!input.trim()) return;
    appendLine(`> ${input}`);
    try {
      await api.post("/api/cardputer/terminal/send", { command: input });
    } catch (e) {
      setStreamError(e.message);
    }
    setInput("");
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter") send();
  };

  const clear = () => setLines([]);

  const copyAll = () => {
    const text = lines.map((l) => l.text).join("\n");
    navigator.clipboard.writeText(text).catch(() => {});
  };

  return (
    <div className="card">
      <div className="card-title">Serial Terminal</div>
      {streamError && <div className="warning-banner">{streamError}</div>}
      <div className="cardputer-terminal-output" ref={outputRef}>
        {lines.length === 0 && <div className="text-dim">(no output yet)</div>}
        {lines.map((l, i) => (
          <div key={i} className="cardputer-terminal-line">
            <span className="cardputer-terminal-ts">[{new Date(l.ts).toLocaleTimeString()}]</span> {l.text}
          </div>
        ))}
      </div>
      <div className="flex" style={{ marginTop: 10 }}>
        <input
          placeholder="Type a command and press Enter"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          style={{ flex: 1 }}
        />
        <button className="btn btn-accent" onClick={send}>Send</button>
        <button className="btn" onClick={clear}>Clear</button>
        <button className="btn" onClick={copyAll}>Copy All</button>
      </div>
    </div>
  );
}

// ---------------- Scripts Tab ----------------

function ScriptsTab({ connected }) {
  const [scripts, setScripts] = useState([]);
  const [active, setActive] = useState(null);
  const [flashMsg, setFlashMsg] = useState(null);
  const fileInputRef = useRef(null);

  const loadScripts = () => api.get("/api/cardputer/scripts").then(setScripts).catch(() => {});

  useEffect(() => { loadScripts(); }, []);

  const newScript = async () => {
    const script = await api.post("/api/cardputer/scripts", { name: "main.py", content: "# new MicroPython script\n" });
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
    setFlashMsg(null);
    await saveScript();
    try {
      await api.post(`/api/cardputer/scripts/${active.id}/flash`, {});
      setFlashMsg("Flash requested successfully.");
    } catch (e) {
      setFlashMsg(`Flash failed: ${e.message}`);
    }
  };

  const importFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setActive({ id: active?.id, name: file.name, content: String(reader.result) });
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const exportFile = () => {
    if (!active) return;
    const blob = new Blob([active.content], { type: "text/x-python" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = active.name?.endsWith(".py") ? active.name : `${active.name || "script"}.py`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 16 }}>
      <div className="card">
        <div className="card-title">Saved Scripts</div>
        <button className="btn btn-accent" style={{ marginBottom: 10 }} onClick={newScript}>+ New Script</button>
        {scripts.map((s) => (
          <div
            key={s.id}
            className={`note-list-item flex-between ${active?.id === s.id ? "active" : ""}`}
            onClick={() => setActive(s)}
            style={{ cursor: "pointer" }}
          >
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
            <div className="flex" style={{ marginTop: 10, flexWrap: "wrap" }}>
              <button className="btn" onClick={saveScript}>Save</button>
              <button className="btn btn-accent" onClick={flashScript} disabled={!connected}>Flash to Device</button>
              <label className="btn" style={{ cursor: "pointer" }}>
                Import .py
                <input ref={fileInputRef} type="file" accept=".py" style={{ display: "none" }} onChange={importFile} />
              </label>
              <button className="btn" onClick={exportFile}>Export .py</button>
            </div>
            {!connected && <div className="text-dim" style={{ marginTop: 6 }}>Connect the Cardputer to enable flashing.</div>}
            {flashMsg && <div className="warning-banner" style={{ marginTop: 10 }}>{flashMsg}</div>}
          </>
        ) : (
          <div className="text-dim">Select or create a script.</div>
        )}
      </div>
    </div>
  );
}

// ---------------- Flash Tab ----------------

function FlashTab() {
  const [file, setFile] = useState(null);
  const [firmwareName, setFirmwareName] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [progressLines, setProgressLines] = useState([]);
  const [flashing, setFlashing] = useState(false);
  const [flashError, setFlashError] = useState(null);
  const [history, setHistory] = useState([]);
  const esRef = useRef(null);

  const loadHistory = () => api.get("/api/cardputer/flash/history").then(setHistory).catch(() => {});

  useEffect(() => {
    loadHistory();
    return () => esRef.current?.close();
  }, []);

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) setFile(f);
  };

  const onFileInput = (e) => {
    const f = e.target.files?.[0];
    if (f) setFile(f);
  };

  const startFlash = async () => {
    if (!file) return;
    setFlashError(null);
    setProgressLines([]);
    setFlashing(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("firmware_name", firmwareName || file.name);
      await fetch(apiUrl("/api/cardputer/flash"), { method: "POST", body: form });
    } catch (e) {
      setFlashError(e.message);
      setFlashing(false);
      return;
    }

    const es = new EventSource(apiUrl("/api/cardputer/flash/status"));
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.line !== undefined) {
          setProgressLines((prev) => [...prev, data.line]);
        }
        if (data.done) {
          setProgressLines((prev) => [...prev, `--- done: ${data.result} ---`]);
          setFlashing(false);
          es.close();
          loadHistory();
        }
      } catch {
        setProgressLines((prev) => [...prev, evt.data]);
      }
    };
    es.onerror = () => {
      setFlashError((prev) => prev || "Lost connection to the flash status stream.");
      setFlashing(false);
      es.close();
    };
    esRef.current = es;
  };

  return (
    <>
      <div className="warning-banner cardputer-flash-warning">
        <strong>Device must be in download mode before flashing:</strong>
        <ol>
          <li>Unplug the Cardputer's USB cable.</li>
          <li>Hold the G0 button.</li>
          <li>Plug the USB cable back in while still holding G0 (or hold G0 and tap RST).</li>
          <li>Release G0 once the device enumerates as <code>/dev/ttyACM*</code>.</li>
        </ol>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Flash Firmware</div>
        <div
          className={`cardputer-dropzone ${dragOver ? "dragover" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          {file ? (
            <span>{file.name} ({(file.size / 1024).toFixed(1)} KB)</span>
          ) : (
            <span className="text-dim">Drag a .bin file here, or use the file picker below</span>
          )}
        </div>
        <input type="file" accept=".bin" onChange={onFileInput} style={{ marginTop: 10 }} />
        <input
          placeholder="firmware name (e.g. Bruce-cardputer-v1.2)"
          value={firmwareName}
          onChange={(e) => setFirmwareName(e.target.value)}
          style={{ marginTop: 10 }}
        />
        <div className="flex" style={{ marginTop: 10 }}>
          <button className="btn btn-accent" onClick={startFlash} disabled={!file || flashing}>
            {flashing ? "Flashing..." : "Flash"}
          </button>
        </div>
        {flashError && <div className="warning-banner" style={{ marginTop: 10 }}>{flashError}</div>}
        {progressLines.length > 0 && (
          <div className="cardputer-flash-log">
            {progressLines.map((l, i) => <div key={i}>{l}</div>)}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-title">Flash History</div>
        {history.length === 0 && <div className="text-dim">No flashes recorded yet.</div>}
        {history.length > 0 && (
          <table className="cardputer-table">
            <thead>
              <tr>
                <th>Firmware</th>
                <th>Port</th>
                <th>Result</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{h.firmware_name}</td>
                  <td>{h.port}</td>
                  <td className={h.result === "success" ? "cardputer-result-ok" : "cardputer-result-fail"}>
                    {h.result}
                  </td>
                  <td>{new Date(h.timestamp).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------------- Firmware Guide Tab ----------------

const FIRMWARE_CARDS = [
  {
    key: "porkchop",
    name: "Porkchop (M5PORKCHOP)",
    what: "WiFi pentesting / wardriving companion firmware for M5Cardputer (ESP32-S3, 240MHz, 8MB flash), with a tongue-in-cheek pig theme.",
    features: [
      "Promiscuous-mode packet capture + EAPOL/PMKID extraction",
      "2.4GHz spectrum analysis with client tracking",
      "Vendor-aware BLE notification spam (Apple/Android/Samsung/Windows)",
      "Beacon injection with vendor IE fingerprinting",
      "ESP-NOW \"PigSync\" sync between Cardputer and companion \"s3rloin\" units",
      "WiGLE export (v1.6 format) plus an undocumented extended internal CSV",
    ],
    connection: "Serial 115200 baud over USB-C is log/diagnostics only (no documented command protocol). WiFi mode joins a 2.4GHz network and serves a web UI at mDNS hostname porkchop.local.",
    flash: null,
    flashNote: "No direct esptool.py command is documented by the project. The README recommends installing/updating via M5 Launcher (preserves NVS) and explicitly warns against M5Burner, which erases NVS.",
    github: "github.com/0ct0sec/M5PORKCHOP",
  },
  {
    key: "bruce",
    name: "Bruce",
    what: "Self-described \"Predatory ESP32 Firmware\" — a broad red-team toolkit supporting Cardputer, M5Stick, T-Deck, T-Embed and other ESP32 boards. AGPL-licensed, framed for legal/authorized security testing.",
    features: [
      "IR, Sub-GHz (with add-on hardware), BLE (beacon/scan, OpenHaystack)",
      "WiFi attacks, RFID, BadUSB",
      "Telnet/SSH/WireGuard client features",
      "The ONLY firmware in this set with a publicly documented serial command interface",
    ],
    connection: "115200 baud, 8N1, no flow control. Documented commands include ir, subghz, music_player, say, led, power, clock, screen, color, tone, gpio, i2c, storage, settings, factory_reset, badusb, js, crypto, uptime, date, free, info, webui, loader. Command style is intentionally compatible with the Flipper Zero CLI. The exact reply schema for info/uptime was not captured in research and should be verified against real hardware.",
    flash: "esptool.py --port /dev/ttyACM0 write_flash 0x00000 Bruce-<device>.bin",
    flashNote: "Primary recommended install path is the web flasher at bruce.computer/flasher (WebSerial-based); m5burner is an alternate.",
    github: "github.com/BruceDevices/firmware (formerly bmorcelli/Bruce)",
  },
  {
    key: "evil",
    name: "Evil-Cardputer (Evil-M5Project)",
    what: "WiFi/Bluetooth ethical-hacking toolkit for Cardputer and several other M5/CYD boards. The Evil-Cardputer build is the most feature-complete variant.",
    features: [
      "WiFi probe sniffing to SD card",
      "Deauth + 4-way handshake / PMKID capture in parallel",
      "Wardriving with WiGLE-format SD output",
      "Beacon spam; Bluetooth-based remote control of the device",
      "SSH shell, BadUSB, and an \"IMSI Catcher\" feature listed in the README (legality/capability not assessed)",
      "Master/slave wardriving: a Cardputer \"master\" aggregates data from up to 14 single-channel ESP32 \"slave\" units for full-spectrum 2.4GHz coverage",
    ],
    featureCountNote: "Feature count is uncertain: the README states \"65+\" across all supported boards combined and \"50+\" on Cardputer specifically. The often-cited \"87+\" figure could not be independently confirmed — treat any single large number with caution and re-check the live README.",
    connection: "No documented serial banner or serial command protocol. Controlled via its own on-device UI, optional Bluetooth remote control, or M5Burner/SD-card-driven config. Requires a top-level evil/ folder on the SD card (with IMG/, sites/, NTLM/, config/, etc. subfolders) — without it, many UI/portal/NTLM/log/DeadDrop features will not work.",
    flash: null,
    flashNote: "Two supported paths: (1) M5Burner with the evil/ SD folder populated separately, or (2) Arduino IDE compilation (requires ESP32 board package v2.1.4 or below — newer cores are explicitly incompatible). No project-specific esptool.py command is published; standard ESP32-S3 esptool flashing applies if flashing a pre-built .bin manually.",
    github: "github.com/7h30th3r0n3/Evil-M5Project",
  },
  {
    key: "m5launcher",
    name: "M5Launcher",
    what: "A multi-firmware bootstrap/launcher (not a pentest tool itself) for M5Stack, LilyGO, CYD, and Marauder-class ESP32 boards. Manages installing, switching between, and updating other firmwares (Bruce, Marauder, Porkchop, etc.).",
    features: [
      "\"PMan\" partition manager: view/create/delete/format partitions, backup/restore data partitions, resize partitions",
      "WebUI served from the device over WiFi for browsing/installing firmware binaries and editing text files/NVS fields",
      "\"Launcher Flasher\" browser-based web installer for initial USB setup (WebSerial/WebUSB-based)",
    ],
    connection: "No public serial banner/protocol documentation was found — treat M5Launcher as serial-silent for identification purposes. (One unrelated touchscreen-calibration trigger via the keyword \"calibrate\" over serial exists but is not a general command interface.)",
    flash: null,
    flashNote: "Initial setup is via the browser-based Launcher Flasher (WebSerial). No standalone esptool.py command documented for this task.",
    github: "github.com/bmorcelli/Launcher",
  },
  {
    key: "micropython",
    name: "MicroPython",
    what: "Generic MicroPython port for ESP32-S3, usable on Cardputer for custom scripting rather than a dedicated pentest toolkit.",
    features: [
      "REPL over USB-CDC serial",
      "Script upload/run workflow matches the Scripts tab in this dashboard",
      "No Cardputer-specific feature set documented in the research pass — general-purpose scripting only",
    ],
    connection: "Native USB CDC-ACM, enumerates as /dev/ttyACM*, conventionally 115200 baud.",
    flash: null,
    flashNote: "Standard ESP32-S3 esptool flashing applies (see Diagnostics/Flash tabs); no MicroPython-specific Cardputer flash command was found during research.",
    github: "micropython.org",
  },
];

function FirmwareGuideTab() {
  return (
    <>
      <div className="text-dim cardputer-guide-note">
        Reference / knowledge base only — these cards describe firmware capabilities documented in
        public READMEs, wikis, and esptool docs as of June 2026. This tab does not remote-control any
        firmware on the device. Facts not publicly confirmed are flagged as such rather than presented
        as certain.
      </div>
      <div className="cardputer-guide-grid">
        {FIRMWARE_CARDS.map((f) => (
          <div key={f.key} className="card cardputer-guide-card">
            <div className="card-title">{f.name}</div>
            <p className="text-dim">{f.what}</p>
            {f.featureCountNote && <div className="warning-banner" style={{ margin: "8px 0" }}>{f.featureCountNote}</div>}
            <strong>Key features</strong>
            <ul>
              {f.features.map((feat, i) => <li key={i}>{feat}</li>)}
            </ul>
            <strong>Connection method</strong>
            <p className="text-dim">{f.connection}</p>
            {f.flash && (
              <>
                <strong>Flash command</strong>
                <div className="cardputer-code-block">{f.flash}</div>
              </>
            )}
            {f.flashNote && <p className="text-dim">{f.flashNote}</p>}
            <strong>GitHub</strong>
            <p className="text-dim">{f.github}</p>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------- Wardriving Tab ----------------

function WardrivingTab() {
  const [captures, setCaptures] = useState([]);
  const [minSignal, setMinSignal] = useState(-100);
  const [encFilter, setEncFilter] = useState("all");

  useEffect(() => {
    api.get("/api/cardputer/porkchop/captures").then(setCaptures).catch(() => {});
  }, []);

  const encryptionTypes = ["all", ...new Set(captures.map((c) => c.encryption).filter(Boolean))];

  const filtered = captures.filter((c) => {
    if ((c.signal ?? -999) < minSignal) return false;
    if (encFilter !== "all" && c.encryption !== encFilter) return false;
    return true;
  });

  const stats = {
    total: filtered.length,
    uniqueSsids: new Set(filtered.map((c) => c.ssid)).size,
    strongest: filtered.length ? Math.max(...filtered.map((c) => c.signal ?? -999)) : null,
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Filters</div>
        <div className="flex" style={{ flexWrap: "wrap" }}>
          <label className="text-dim">
            Min signal (dBm): {minSignal}
            <input
              type="range"
              min="-100"
              max="0"
              value={minSignal}
              onChange={(e) => setMinSignal(+e.target.value)}
              style={{ marginLeft: 8, width: 160 }}
            />
          </label>
          <select value={encFilter} onChange={(e) => setEncFilter(e.target.value)}>
            {encryptionTypes.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <a className="btn" href={apiUrl("/api/cardputer/porkchop/wigle-export")} target="_blank" rel="noreferrer">
            Export WiGLE CSV
          </a>
        </div>
      </div>

      <div className="cardputer-stats-row">
        <div className="cardputer-stat-box"><strong>{stats.total}</strong><span className="text-dim">Total networks</span></div>
        <div className="cardputer-stat-box"><strong>{stats.uniqueSsids}</strong><span className="text-dim">Unique SSIDs</span></div>
        <div className="cardputer-stat-box"><strong>{stats.strongest ?? "—"}</strong><span className="text-dim">Strongest signal (dBm)</span></div>
      </div>

      <div className="card">
        <div className="card-title">Captured Networks</div>
        {filtered.length === 0 && <div className="text-dim">No captures match the current filters.</div>}
        {filtered.length > 0 && (
          <table className="cardputer-table">
            <thead>
              <tr>
                <th>SSID</th>
                <th>BSSID</th>
                <th>Signal</th>
                <th>Encryption</th>
                <th>Lat</th>
                <th>Lng</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id}>
                  <td>{c.ssid || "(hidden)"}</td>
                  <td>{c.bssid}</td>
                  <td>{c.signal}</td>
                  <td>{c.encryption}</td>
                  <td>{c.lat}</td>
                  <td>{c.lng}</td>
                  <td>{new Date(c.timestamp).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------------- Diagnostics Tab ----------------

const COMMON_FIXES = [
  { title: "esptool not installed", body: "Install esptool: `pip install esptool --break-system-packages` (or use your distro's package, e.g. `sudo dnf install esptool` on Fedora)." },
  { title: "Permission denied / port not accessible", body: "Add yourself to the dialout group (`sudo usermod -aG dialout $USER`, then log out/in) so non-root users can access /dev/ttyACM*." },
  { title: "Device not in download mode", body: "Hold the G0 (BOOT) button while plugging in the USB cable, or hold G0 while tapping RST, to force the device into the ROM serial bootloader. esptool's automatic DTR/RTS reset usually handles this without manual button presses, but use this as a fallback if a flash attempt fails to start." },
  { title: "Flash fails partway through", body: "Drop to a lower/default baud rate and retry — 460800 is usually safe, but some USB cables/hubs are unreliable at 921600." },
  { title: "Port keeps disappearing during flash", body: "This is expected — the ESP32-S3's CDC-ACM port re-enumerates when entering/exiting bootloader mode. Don't treat it as an error." },
];

function DiagnosticsTab() {
  const [diagnosis, setDiagnosis] = useState(null);

  useEffect(() => {
    api.get("/api/cardputer/diagnose").then(setDiagnosis).catch(() => {});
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
              {!c.passed && c.fix && <div className="cardputer-code-block">{c.fix}</div>}
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-title">Common Fixes</div>
        {COMMON_FIXES.map((f) => (
          <div key={f.title} className="note-list-item">
            <strong>{f.title}</strong>
            <div className="text-dim">{f.body}</div>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------- Page ----------------

export default function CardputerPage() {
  const [status, setStatus] = useState({ connected: false });
  const [tab, setTab] = useState("terminal");
  const [refreshKey, setRefreshKey] = useState(0);
  const [connError, setConnError] = useState(null);

  useEffect(() => {
    const poll = () => api.get("/api/cardputer/status").then(setStatus).catch(() => setStatus({ connected: false }));
    poll();
    const id = setInterval(poll, 5000);
    return () => clearInterval(id);
  }, []);

  const connect = async () => {
    setConnError(null);
    try {
      await api.post("/api/cardputer/connect", {});
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setConnError(e.message);
    }
  };

  const disconnect = async () => {
    setConnError(null);
    try {
      await api.post("/api/cardputer/disconnect", {});
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setConnError(e.message);
    }
  };

  return (
    <div>
      <div className="flex-between" style={{ marginBottom: 16 }}>
        <h1 className="page-title" style={{ margin: 0 }}>Cardputer</h1>
        <div className="flex">
          {!status.connected ? (
            <button className="btn btn-accent" onClick={connect}>Connect</button>
          ) : (
            <button className="btn btn-danger" onClick={disconnect}>Disconnect</button>
          )}
        </div>
      </div>

      <StatusBar status={status} />

      {!status.connected && (
        <div className="warning-banner">
          Cardputer not detected. See the Diagnostics tab for troubleshooting.
        </div>
      )}
      {connError && <div className="warning-banner">{connError}</div>}

      <div className="hackrf-tabs">
        {TABS.map((t) => (
          <button key={t.key} className={`hackrf-tab ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "terminal" && <TerminalTab />}
      {tab === "scripts" && <ScriptsTab connected={status.connected} />}
      {tab === "flash" && <FlashTab />}
      {tab === "guide" && <FirmwareGuideTab />}
      {tab === "wardriving" && <WardrivingTab />}
      {tab === "diagnostics" && <DiagnosticsTab />}

      <div style={{ marginTop: 16 }}>
        <HardwareEventLog device="cardputer" refreshKey={refreshKey} />
      </div>
    </div>
  );
}
