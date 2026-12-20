import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider } from "@tanstack/react-router";
import { DataPage } from "./DataPage";
import { RulesPage } from "./RulesPage";
import { TimetablePage } from "./TimetablePage";
import { SaveFeedback } from "./Autosave";
import { Diagnostics } from "./Diagnostics";
import "./styles.css";

import { watchLocalBuild } from "./autoRefresh";

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } });
watchLocalBuild(queryClient);

const rootRoute = createRootRoute({
  component: () => (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/timetable" className="brand" aria-label="Academic Timetable Workbench">
            <span className="brand-mark" aria-hidden="true">TT</span>
            <span className="brand-text">
              <strong>Timetable Workbench</strong>
              <span>Constraint-based academic scheduler</span>
            </span>
          </Link>
          <nav className="top" aria-label="Workbench steps">
            <Link to="/" activeOptions={{ exact: true }}>
              <span className="step-num">1</span> Data
            </Link>
            <Link to="/rules">
              <span className="step-num">2</span> Rules
            </Link>
            <Link to="/timetable">
              <span className="step-num">3</span> Timetable
            </Link>
            <Link to="/diagnostics">Diagnostics</Link>
          </nav>
        </div>
      </header>
      <SaveFeedback />
      <main>
        <Outlet />
      </main>
    </>
  ),
});

const dataRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: DataPage });
const rulesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/rules", component: RulesPage });
const timetableRoute = createRoute({ getParentRoute: () => rootRoute, path: "/timetable", component: TimetablePage });
const diagnosticRoute = createRoute({ getParentRoute: () => rootRoute, path: "/diagnostics", component: Diagnostics });
const router = createRouter({ routeTree: rootRoute.addChildren([dataRoute, rulesRoute, timetableRoute, diagnosticRoute]) });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
