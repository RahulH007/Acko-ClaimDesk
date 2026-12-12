import { useEffect, useState } from "react";
import { API_BASE } from "./api";
import ClaimsQueue, { QUEUE_SEARCH_KEY } from "./screens/ClaimsQueue.jsx";
import ClaimDetail from "./screens/ClaimDetail.jsx";

// Each screen has its own URL so the browser's Back button, refresh and
// shared links work:  /  -> queue,  /claims/CL-0115  -> claim detail.
function viewFromPath(pathname) {
  const match = pathname.match(/^\/claims\/([^/]+)\/?$/);
  if (match) {
    return { name: "detail", claimId: decodeURIComponent(match[1]) };
  }
  return { name: "queue", claimId: null };
}

function pathFromView(view) {
  return view.name === "detail"
    ? `/claims/${encodeURIComponent(view.claimId)}`
    : `/${window.sessionStorage.getItem(QUEUE_SEARCH_KEY) || ""}`;
}

export default function App() {
  const [view, setView] = useState(() => viewFromPath(window.location.pathname));

  useEffect(() => {
    function handlePopState() {
      setView(viewFromPath(window.location.pathname));
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  function navigate(nextView) {
    const path = pathFromView(nextView);
    if (window.location.pathname + window.location.search !== path) {
      window.history.pushState(null, "", path);
    }
    setView(nextView);
    window.scrollTo(0, 0);
  }

  return (
    <main className="page">
      <header className="topbar">
        <div>
          <span className="brand">
            <span className="brand-logo">
              <img src="/acko-logo.svg" alt="ACKO" />
            </span>
            <span>ClaimDesk</span>
          </span>
          <span className="badge">Ops</span>
        </div>
        <span className="port">localhost:3001</span>
      </header>

      {view.name === "queue" ? (
        <ClaimsQueue
          onOpenClaim={(claimId) => navigate({ name: "detail", claimId })}
        />
      ) : (
        <ClaimDetail
          key={view.claimId}
          claimId={view.claimId}
          onBack={() => navigate({ name: "queue", claimId: null })}
        />
      )}

      <footer>
        Ops app · port 3001 · API {API_BASE}
      </footer>
    </main>
  );
}
