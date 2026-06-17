import { useEffect, useState } from "react";
import { api } from "../api/client.js";

export default function CommandRunner() {
  const [command, setCommand] = useState("");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState([]);

  const loadHistory = () => api.get("/api/commands").then(setHistory).catch(() => {});

  useEffect(() => {
    loadHistory();
  }, []);

  const run = async () => {
    if (!command.trim() || running) return;
    setRunning(true);
    setOutput("running...");
    try {
      const result = await api.post("/api/commands/run", { command });
      setOutput(result.output || "(no output)");
    } catch (e) {
      setOutput(`error: ${e.message}`);
    } finally {
      setRunning(false);
      loadHistory();
    }
  };

  return (
    <div>
      <h1 className="page-title">Quick Command Runner</h1>
      <div className="warning-banner">
        ⚠ WARNING: Commands run with the privileges of the backend container/host. Only run
        these against systems and networks you are explicitly authorized to test. Unauthorized
        scanning or exploitation of systems you don't own is illegal.
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">Run Command</div>
        <textarea
          rows={3}
          placeholder="e.g. nmap -sV 192.168.50.0/24"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <div style={{ marginTop: 8 }}>
          <button className="btn btn-accent" onClick={run} disabled={running}>
            {running ? "Running..." : "Run"}
          </button>
        </div>
        <div className="card-title" style={{ marginTop: 16 }}>Output</div>
        <div className="terminal">{output}</div>
      </div>

      <div className="card">
        <div className="card-title">History</div>
        {history.length === 0 && <div className="text-dim">No commands run yet.</div>}
        {history.map((h) => (
          <div key={h.id} className="note-list-item" onClick={() => { setCommand(h.command); setOutput(h.output); }}>
            <div className="flex-between">
              <span>$ {h.command}</span>
              <span className="text-dim">exit {h.exit_code}</span>
            </div>
            <div className="text-dim">{new Date(h.ran_at).toLocaleString()}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
