import { Link, useLocation } from "react-router-dom";
import { LayoutDashboard, BarChart3, FileText, Landmark, LineChart, Newspaper, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { CASE_LAW_ONLY } from "@/lib/api";

const items = [
  { to: "/app", label: "Matters", icon: LayoutDashboard, id: "nav-matters" },
  { to: "/decisions", label: "Case law", icon: Landmark, id: "nav-decisions", caseLaw: true },
  { to: "/tribunal-data", label: "Data", icon: LineChart, id: "nav-tribunal-data", caseLaw: true },
  { to: "/digest", label: "Daily digest", icon: Newspaper, id: "nav-digest", caseLaw: true },
  { to: "/forms", label: "Tribunal forms", icon: FileText, id: "nav-forms" },
  { to: "/analytics", label: "Insights", icon: BarChart3, id: "nav-analytics" },
  { to: "/predictor", label: "Outcome predictor", icon: TrendingUp, id: "nav-predictor", caseLaw: true },
];

export const Nav = () => {
  const loc = useLocation();
  const shown = CASE_LAW_ONLY ? items.filter((it) => it.caseLaw) : items;
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-stone-50/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
        <Link to={CASE_LAW_ONLY ? "/decisions" : "/"} data-testid="nav-logo" className="flex items-center gap-2.5">
          <span className="font-serif text-2xl font-semibold tracking-tight text-slate-900">Employment</span>
        </Link>
        <nav className="flex items-center gap-1">
          {shown.map((it) => {
            const active = loc.pathname.startsWith(it.to);
            const Icon = it.icon;
            return (
              <Link
                key={it.to}
                to={it.to}
                data-testid={it.id}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                )}
              >
                <Icon className="h-4 w-4" /> <span className="hidden sm:inline">{it.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
