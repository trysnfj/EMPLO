import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { CASE_LAW_ONLY } from "@/lib/api";
import { Toaster } from "@/components/ui/sonner";
import Landing from "@/pages/Landing";
import Dashboard from "@/pages/Dashboard";
import Intake from "@/pages/Intake";
import Matter from "@/pages/Matter";
import Forms from "@/pages/Forms";
import Analytics from "@/pages/Analytics";
import Decisions from "@/pages/Decisions";
import Decision from "@/pages/Decision";

function App() {
  return (
    <div className="App">
      <div className="grain-overlay" />
      <BrowserRouter>
        {CASE_LAW_ONLY ? (
          <Routes>
            <Route path="/decisions" element={<Decisions />} />
            <Route path="/decisions/:slug" element={<Decision />} />
            <Route path="*" element={<Navigate to="/decisions" replace />} />
          </Routes>
        ) : (
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/app" element={<Dashboard />} />
          <Route path="/intake/:id" element={<Intake />} />
          <Route path="/matter/:id" element={<Matter />} />
          <Route path="/forms" element={<Forms />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/decisions" element={<Decisions />} />
          <Route path="/decisions/:slug" element={<Decision />} />
        </Routes>
        )}
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </div>
  );
}

export default App;
