import { useEffect, useState } from "react";
import { api } from "../api/client.js";

export default function HardwareEventLog({ device, refreshKey }) {
  const [events, setEvents] = useState([]);

  useEffect(() => {
    api.get(`/api/${device}/events`).then(setEvents).catch(() => {});
  }, [device, refreshKey]);

  return (
    <div className="card">
      <div className="card-title">Event Log</div>
      {events.length === 0 && <div className="text-dim">No events yet.</div>}
      {events.map((e) => (
        <div key={e.id} className="note-list-item">
          <div className="flex-between">
            <span>{e.event_type}</span>
            <span className="text-dim">{new Date(e.created_at).toLocaleString()}</span>
          </div>
          {e.message && <div className="text-dim">{e.message}</div>}
        </div>
      ))}
    </div>
  );
}
