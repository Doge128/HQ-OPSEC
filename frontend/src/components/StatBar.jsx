export default function StatBar({ label, percent, sub }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div className="flex-between">
        <span>{label}</span>
        <span className="text-dim">{sub}</span>
      </div>
      <div className="progress-bar">
        <div className="progress-fill" style={{ width: `${Math.min(percent, 100)}%` }} />
      </div>
    </div>
  );
}
