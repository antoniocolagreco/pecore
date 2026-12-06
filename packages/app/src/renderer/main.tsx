import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createHashRouter, Navigate, RouterProvider } from "react-router";
import { startLive } from "./api/live";
import { ViewHistoryProvider } from "./components/ViewHistoryProvider";
import { Showcase } from "./gallery/Showcase";
import { Layout } from "./shell/Layout";
import { ThemeLoader } from "./theme/ThemeLoader";
import * as screens from "./screens";
import { ToastProvider, TooltipProvider } from "./ds/overlay";
import "./ds/tokens.css";
import "./theme/global.css";

const router = createHashRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <screens.Factory /> },
      { path: "/jobs", element: <screens.Jobs /> },
      { path: "/jobs/:id", element: <screens.JobView /> },
      { path: "/usage", element: <screens.Usage /> },
      { path: "/notifications", element: <screens.Notifications /> },
      { path: "/notifications/:id", element: <screens.Notifications /> },
      { path: "/projects", element: <screens.Projects /> },
      { path: "/projects/new", element: <screens.NewProjectWizard /> },
      { path: "/projects/:id", element: <screens.ProjectPage /> },
      { path: "/edit/node/*", element: <screens.NodeEditor /> },
      { path: "/edit/workflow/*", element: <screens.WorkflowEditor /> },
      { path: "/nodes", element: <screens.Nodes /> },
      { path: "/nodes/new", element: <screens.NodeEditor newTemplate /> },
      { path: "/workflows", element: <screens.Workflows /> },
      { path: "/workflows/new", element: <screens.WorkflowEditor newTemplate /> },
      { path: "/agents", element: <screens.Agents /> },
      { path: "/agents/edit/:id?", element: <screens.AgentCatalogEditor /> },
      { path: "/settings", element: <screens.Settings /> },
      { path: "/showcase", element: <Showcase /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

startLive();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider>
      <ToastProvider>
        <ThemeLoader />
        <ViewHistoryProvider><RouterProvider router={router} /></ViewHistoryProvider>
      </ToastProvider>
    </TooltipProvider>
  </StrictMode>,
);
