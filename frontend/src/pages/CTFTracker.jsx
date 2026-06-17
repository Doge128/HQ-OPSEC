import { useEffect, useState } from "react";
import { api } from "../api/client.js";

const STATUS_COLORS = {
  unsolved: "var(--text-dim)",
  "in-progress": "var(--warning)",
  solved: "var(--accent)",
};

export default function CTFTracker() {
  const [ctfs, setCtfs] = useState([]);
  const [active, setActive] = useState(null);
  const [form, setForm] = useState({ name: "", date: "", platform: "HTB", notes: "" });
  const [challengeForm, setChallengeForm] = useState({ name: "", category: "web", points: 0 });

  const load = async () => {
    const data = await api.get("/api/ctf");
    setCtfs(data);
    if (active) {
      const refreshed = data.find((c) => c.id === active.id);
      setActive(refreshed || null);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const createCtf = async () => {
    if (!form.name) return;
    await api.post("/api/ctf", {
      name: form.name,
      date: form.date ? new Date(form.date).toISOString() : null,
      platform: form.platform,
      notes: form.notes,
    });
    setForm({ name: "", date: "", platform: "HTB", notes: "" });
    load();
  };

  const deleteCtf = async (id) => {
    await api.del(`/api/ctf/${id}`);
    if (active?.id === id) setActive(null);
    load();
  };

  const addChallenge = async () => {
    if (!active || !challengeForm.name) return;
    await api.post(`/api/ctf/${active.id}/challenges`, challengeForm);
    setChallengeForm({ name: "", category: "web", points: 0 });
    load();
  };

  const cycleStatus = async (challenge) => {
    const order = ["unsolved", "in-progress", "solved"];
    const next = order[(order.indexOf(challenge.status) + 1) % order.length];
    await api.put(`/api/ctf/challenges/${challenge.id}`, { status: next });
    load();
  };

  const deleteChallenge = async (id) => {
    await api.del(`/api/ctf/challenges/${id}`);
    load();
  };

  const solveRate = (ctf) => {
    if (!ctf.challenges.length) return 0;
    return Math.round((ctf.challenges.filter((c) => c.status === "solved").length / ctf.challenges.length) * 100);
  };

  return (
    <div>
      <h1 className="page-title">CTF Tracker</h1>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">New CTF</div>
        <div className="grid">
          <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          <select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
            <option>HTB</option>
            <option>THM</option>
            <option>CTFtime</option>
          </select>
          <button className="btn btn-accent" onClick={createCtf}>Create CTF</button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: 16 }}>
        <div className="card">
          <div className="card-title">Active CTFs</div>
          {ctfs.map((c) => (
            <div key={c.id} className="note-list-item" onClick={() => setActive(c)}>
              <div className="flex-between">
                <strong>{c.name}</strong>
                <button className="btn btn-danger" onClick={(e) => { e.stopPropagation(); deleteCtf(c.id); }}>x</button>
              </div>
              <div className="text-dim">{c.platform} · {c.challenges.length} challenges</div>
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${solveRate(c)}%` }} />
              </div>
              <div className="text-dim">{solveRate(c)}% solved</div>
            </div>
          ))}
        </div>

        <div className="card">
          {active ? (
            <>
              <h2>{active.name}</h2>
              <div className="text-dim" style={{ marginBottom: 12 }}>
                {active.platform} {active.date ? `· ${new Date(active.date).toLocaleDateString()}` : ""}
              </div>

              <div className="flex" style={{ marginBottom: 12 }}>
                <input
                  placeholder="Challenge name"
                  value={challengeForm.name}
                  onChange={(e) => setChallengeForm({ ...challengeForm, name: e.target.value })}
                />
                <input
                  placeholder="category"
                  value={challengeForm.category}
                  onChange={(e) => setChallengeForm({ ...challengeForm, category: e.target.value })}
                />
                <input
                  type="number"
                  placeholder="points"
                  value={challengeForm.points}
                  onChange={(e) => setChallengeForm({ ...challengeForm, points: parseInt(e.target.value) || 0 })}
                />
                <button className="btn btn-accent" onClick={addChallenge}>Add</button>
              </div>

              {active.challenges.map((ch) => (
                <div key={ch.id} className="note-list-item flex-between">
                  <div>
                    <strong>{ch.name}</strong>
                    <span className="text-dim"> · {ch.category} · {ch.points}pts</span>
                  </div>
                  <div className="flex">
                    <span
                      className="btn"
                      style={{ color: STATUS_COLORS[ch.status], borderColor: STATUS_COLORS[ch.status] }}
                      onClick={() => cycleStatus(ch)}
                    >
                      {ch.status}
                    </span>
                    <button className="btn btn-danger" onClick={() => deleteChallenge(ch.id)}>x</button>
                  </div>
                </div>
              ))}
              {active.challenges.length === 0 && <div className="text-dim">No challenges yet.</div>}
            </>
          ) : (
            <div className="text-dim">Select a CTF to view challenges.</div>
          )}
        </div>
      </div>
    </div>
  );
}
