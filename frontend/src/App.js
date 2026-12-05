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
import { lazy, Suspense } from "react";

// Charts and the PDF library load only when these pages are opened.
const Insights = lazy(() => import("@/pages/Insights"));
const Awards = lazy(() => import("@/pages/Awards"));
const Digest = lazy(() => import("@/pages/Digest"));
const Predictor = lazy(() => import("@/pages/Predictor"));

function App() {
  return (
    <div className="App">
      <div className="grain-overlay" />
      <BrowserRouter>
        <Suspense fallback={<div className="p-10 text-sm text-slate-500">Loading…</div>}>
        {CASE_LAW_ONLY ? (
          <Routes>
            <Route path="/decisions" element={<Decisions />} />
            <Route path="/decisions/:slug" element={<Decision />} />
            <Route path="/tribunal-data" element={<Insights />} />
            <Route path="/tribunal-data/awards" element={<Awards />} />
            <Route path="/digest" element={<Digest />} />
            <Route path="/predictor" element={<Predictor />} />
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
          <Route path="/tribunal-data" element={<Insights />} />
          <Route path="/tribunal-data/awards" element={<Awards />} />
          <Route path="/digest" element={<Digest />} />
          <Route path="/predictor" element={<Predictor />} />
        </Routes>
        )}
        </Suspense>
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </div>
  );
}

export default App;
