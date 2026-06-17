import { NavLink } from "react-router-dom";

const links = [
  { to: "/", label: "Dashboard", icon: "🏠" },
  { to: "/notes", label: "Notes", icon: "📝" },
  { to: "/ctf", label: "CTF Tracker", icon: "🚩" },
  { to: "/tools", label: "Tool Status", icon: "🛰️" },
  { to: "/commands", label: "Command Runner", icon: "💻" },
  { to: "/hardware", label: "Hardware", icon: "🔌" },
  { to: "/ai-recon", label: "AI Recon", icon: "🤖" },
  { to: "/ai-settings", label: "AI Settings", icon: "⚙️" },
];

export default function Sidebar() {
  return (
    <div className="sidebar">
      <div className="sidebar-brand">// HQ</div>
      <nav className="sidebar-nav">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.to === "/"}
            className={({ isActive }) => "sidebar-link" + (isActive ? " active" : "")}
          >
            <span>{link.icon}</span>
            <span>{link.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
