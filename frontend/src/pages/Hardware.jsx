import { NavLink, Routes, Route, Navigate } from "react-router-dom";
import FlipperPage from "./hardware/FlipperPage.jsx";
import HackRFPage from "./hardware/HackRFPage.jsx";
import CardputerPage from "./hardware/CardputerPage.jsx";

const subLinks = [
  { to: "flipper", label: "🐬 Flipper Zero" },
  { to: "hackrf", label: "📡 HackRF H4M" },
  { to: "cardputer", label: "⌨️ Cardputer" },
];

export default function Hardware() {
  return (
    <div>
      <h1 className="page-title">Hardware</h1>
      <div className="flex" style={{ marginBottom: 16 }}>
        {subLinks.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            className={({ isActive }) => "btn" + (isActive ? " btn-accent" : "")}
          >
            {l.label}
          </NavLink>
        ))}
      </div>
      <Routes>
        <Route index element={<Navigate to="flipper" replace />} />
        <Route path="flipper" element={<FlipperPage />} />
        <Route path="hackrf" element={<HackRFPage />} />
        <Route path="cardputer" element={<CardputerPage />} />
      </Routes>
    </div>
  );
}
