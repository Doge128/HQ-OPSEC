import { Routes, Route } from "react-router-dom";
import Sidebar from "./components/Sidebar.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Notes from "./pages/Notes.jsx";
import CTFTracker from "./pages/CTFTracker.jsx";
import ToolStatus from "./pages/ToolStatus.jsx";
import CommandRunner from "./pages/CommandRunner.jsx";
import Hardware from "./pages/Hardware.jsx";
import AIRecon from "./components/AIRecon.jsx";
import AISettings from "./components/AISettings.jsx";

export default function App() {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-content">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/notes" element={<Notes />} />
          <Route path="/ctf" element={<CTFTracker />} />
          <Route path="/tools" element={<ToolStatus />} />
          <Route path="/commands" element={<CommandRunner />} />
          <Route path="/hardware/*" element={<Hardware />} />
          <Route path="/ai-recon" element={<AIRecon />} />
          <Route path="/ai-settings" element={<AISettings />} />
        </Routes>
      </div>
    </div>
  );
}
