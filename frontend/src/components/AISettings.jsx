import { useEffect, useState } from "react";
import { api } from "../api/client.js";

const ANTHROPIC_MODELS = ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"];

export default function AISettings() {
  const [config, setConfig] = useState(null);
  const [provider, setProvider] = useState("ollama");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [ollamaModels, setOllamaModels] = useState([]);
  const [testResult, setTestResult] = useState(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const [systemPrompt, setSystemPrompt] = useState("");
  const [savingPrompt, setSavingPrompt] = useState(false);

  const load = () => {
    api.get("/api/ai/config").then((c) => {
      setConfig(c);
      setProvider(c.provider);
      setModel(c.model);
      setBaseUrl(c.base_url);
      setSystemPrompt(c.system_prompt);
    });
  };

  const loadModels = () => {
    api.get("/api/ai/models").then((d) => setOllamaModels(d.models || [])).catch(() => {});
  };

  useEffect(() => {
    load();
    loadModels();
  }, []);

  const save = async () => {
    setSaving(true);
    setTestResult(null);
    try {
      const payload = { provider, model, base_url: baseUrl };
      if (apiKey) payload.api_key = apiKey;
      const updated = await api.post("/api/ai/config", payload);
      setConfig(updated);
      setApiKey("");
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const payload = { provider, model, base_url: baseUrl };
      if (apiKey) payload.api_key = apiKey;
      const result = await api.post("/api/ai/test-connection", payload);
      setTestResult(result);
    } catch (e) {
      setTestResult({ ok: false, detail: e.message });
    } finally {
      setTesting(false);
    }
  };

  const savePrompt = async () => {
    setSavingPrompt(true);
    try {
      const updated = await api.post("/api/ai/config", { system_prompt_override: systemPrompt });
      setConfig(updated);
    } finally {
      setSavingPrompt(false);
    }
  };

  const resetPrompt = async () => {
    setSavingPrompt(true);
    try {
      const updated = await api.post("/api/ai/system-prompt/reset", {});
      setConfig(updated);
      setSystemPrompt(updated.system_prompt);
    } finally {
      setSavingPrompt(false);
    }
  };

  if (!config) return <div>Loading...</div>;

  return (
    <div>
      <h1 className="page-title">AI Settings</h1>

      <div className="grid">
        <div className="card">
          <div className="card-title">Provider</div>
          <div style={{ marginBottom: 14 }}>
            {[
              { id: "ollama", label: "Ollama (Local)" },
              { id: "anthropic", label: "Anthropic API" },
              { id: "openai", label: "OpenAI Compatible" },
            ].map((p) => (
              <label key={p.id} className="flex" style={{ marginBottom: 6, cursor: "pointer" }}>
                <input
                  type="radio"
                  style={{ width: "auto" }}
                  name="provider"
                  checked={provider === p.id}
                  onChange={() => setProvider(p.id)}
                />
                <span>{p.label}</span>
              </label>
            ))}
          </div>

          {provider === "ollama" && (
            <>
              <div className="text-dim" style={{ marginBottom: 4 }}>Model</div>
              <select value={model} onChange={(e) => setModel(e.target.value)} style={{ marginBottom: 10 }}>
                <option value={model}>{model || "(custom — see below)"}</option>
                {ollamaModels.filter((m) => m !== model).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <input
                placeholder="Custom model name override"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                style={{ marginBottom: 10 }}
              />
              <input
                placeholder="Base URL (e.g. http://localhost:11434)"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                style={{ marginBottom: 10 }}
              />
            </>
          )}

          {provider === "anthropic" && (
            <>
              <input
                placeholder="API key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                style={{ marginBottom: 10 }}
              />
              <div className="text-dim" style={{ marginBottom: 4 }}>
                {config.has_api_key ? "A key is already saved — leave blank to keep it." : "No key saved yet."}
              </div>
              <select value={model} onChange={(e) => setModel(e.target.value)} style={{ marginBottom: 10 }}>
                {ANTHROPIC_MODELS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </>
          )}

          {provider === "openai" && (
            <>
              <input
                placeholder="API key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                style={{ marginBottom: 10 }}
              />
              <div className="text-dim" style={{ marginBottom: 4 }}>
                {config.has_api_key ? "A key is already saved — leave blank to keep it." : "No key saved yet."}
              </div>
              <input
                placeholder="Base URL"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                style={{ marginBottom: 10 }}
              />
              <input
                placeholder="Model name"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                style={{ marginBottom: 10 }}
              />
            </>
          )}

          <div className="flex">
            <button className="btn btn-accent" onClick={save} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </button>
            <button className="btn" onClick={testConnection} disabled={testing}>
              {testing ? "Testing..." : "Test Connection"}
            </button>
          </div>
          {testResult && (
            <div className="text-dim" style={{ marginTop: 8, color: testResult.ok ? "var(--accent)" : "var(--danger)" }}>
              {testResult.ok ? "✓ " : "✗ "}{testResult.detail}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">System Prompt</div>
          <textarea
            rows={20}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            style={{ marginBottom: 10 }}
          />
          <div className="flex">
            <button className="btn btn-accent" onClick={savePrompt} disabled={savingPrompt}>Save</button>
            <button className="btn" onClick={resetPrompt} disabled={savingPrompt}>Reset to Default</button>
          </div>
        </div>
      </div>
    </div>
  );
}
