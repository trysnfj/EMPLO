import "@/App.css";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import Landing from "@/pages/Landing";
import Dashboard from "@/pages/Dashboard";
import Intake from "@/pages/Intake";
import Matter from "@/pages/Matter";
import Forms from "@/pages/Forms";
import Analytics from "@/pages/Analytics";
import Predictor from "@/pages/Predictor";

function App() {
  return (
    <div className="App">
      <div className="grain-overlay" />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/app" element={<Dashboard />} />
          <Route path="/intake/:id" element={<Intake />} />
          <Route path="/matter/:id" element={<Matter />} />
          <Route path="/forms" element={<Forms />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/predictor" element={<Predictor />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </div>
  );
}

export default App;
