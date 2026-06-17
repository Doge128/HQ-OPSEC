import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { api } from "../api/client.js";

export default function Notes() {
  const [notes, setNotes] = useState([]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(null);
  const [preview, setPreview] = useState(false);
  const saveTimer = useRef(null);

  const load = (q = query) => {
    api.get(`/api/notes?q=${encodeURIComponent(q)}`).then(setNotes).catch(() => {});
  };

  useEffect(() => {
    load("");
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  const createNote = async () => {
    const note = await api.post("/api/notes", { title: "Untitled", content: "", tags: "" });
    setActive(note);
    load();
  };

  const selectNote = (note) => {
    setActive(note);
    setPreview(false);
  };

  const scheduleSave = (updated) => {
    setActive(updated);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      await api.put(`/api/notes/${updated.id}`, {
        title: updated.title,
        content: updated.content,
        tags: updated.tags,
        pinned: updated.pinned,
      });
      load();
    }, 600);
  };

  const togglePin = async (note) => {
    await api.put(`/api/notes/${note.id}`, { pinned: !note.pinned });
    load();
    if (active?.id === note.id) setActive({ ...active, pinned: !note.pinned });
  };

  const deleteNote = async (note) => {
    await api.del(`/api/notes/${note.id}`);
    if (active?.id === note.id) setActive(null);
    load();
  };

  return (
    <div>
      <h1 className="page-title">Notes</h1>
      <div className="flex" style={{ marginBottom: 16 }}>
        <input placeholder="Search notes / tags..." value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn btn-accent" onClick={createNote}>+ New Note</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 16 }}>
        <div className="card">
          <div className="card-title">All Notes</div>
          {notes.map((n) => (
            <div key={n.id} className="note-list-item" onClick={() => selectNote(n)}>
              <div className="flex-between">
                <strong>{n.pinned ? "📌 " : ""}{n.title || "Untitled"}</strong>
              </div>
              <div className="text-dim">{n.content.slice(0, 40)}</div>
              <div>{n.tags.split(",").filter(Boolean).map((t) => <span className="tag" key={t}>#{t.trim()}</span>)}</div>
            </div>
          ))}
        </div>

        <div className="card">
          {active ? (
            <>
              <div className="flex-between" style={{ marginBottom: 10 }}>
                <input
                  style={{ fontSize: 16, fontWeight: 700 }}
                  value={active.title}
                  onChange={(e) => scheduleSave({ ...active, title: e.target.value })}
                />
                <div className="flex">
                  <button className="btn" onClick={() => togglePin(active)}>
                    {active.pinned ? "Unpin" : "Pin"}
                  </button>
                  <button className="btn" onClick={() => setPreview(!preview)}>
                    {preview ? "Edit" : "Preview"}
                  </button>
                  <button className="btn btn-danger" onClick={() => deleteNote(active)}>Delete</button>
                </div>
              </div>
              <input
                placeholder="tags (comma separated, e.g. ctf,recon)"
                value={active.tags}
                onChange={(e) => scheduleSave({ ...active, tags: e.target.value })}
                style={{ marginBottom: 10 }}
              />
              {preview ? (
                <div className="card" style={{ minHeight: 300 }}>
                  <ReactMarkdown>{active.content}</ReactMarkdown>
                </div>
              ) : (
                <textarea
                  rows={18}
                  value={active.content}
                  onChange={(e) => scheduleSave({ ...active, content: e.target.value })}
                  placeholder="Write markdown here..."
                />
              )}
              <div className="text-dim" style={{ marginTop: 6 }}>Auto-saves as you type</div>
            </>
          ) : (
            <div className="text-dim">Select a note or create a new one.</div>
          )}
        </div>
      </div>
    </div>
  );
}
