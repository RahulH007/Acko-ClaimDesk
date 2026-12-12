import { useState } from "react";
import FindPolicy from "./screens/FindPolicy.jsx";
import Home from "./screens/Home.jsx";
import FileClaim from "./screens/FileClaim.jsx";
import TrackClaim from "./screens/TrackClaim.jsx";

export default function App() {
  const [account, setAccount] = useState(null);
  const [view, setView] = useState("home");
  const [trackedClaim, setTrackedClaim] = useState(null);

  function handleFound(data) {
    setAccount(data);
    setTrackedClaim(null);
    setView("home");
  }

  function handleFindAnother() {
    setAccount(null);
    setTrackedClaim(null);
    setView("home");
  }

  function handleFiled(claim) {
    setAccount((current) => {
      if (!current) return current;
      const alreadyThere = current.claims.some(
        (item) => item.claim_id === claim.claim_id
      );
      return {
        ...current,
        claims: alreadyThere ? current.claims : [claim, ...current.claims],
      };
    });
    setTrackedClaim(claim.claim_id);
    setView("track");
  }

  function handleTrackClaim(claimId) {
    setTrackedClaim(claimId);
    setView("track");
  }

  return (
    <main className="page">
      {!account && <FindPolicy onFound={handleFound} />}

      {account && view === "home" && (
        <Home
          policy={account.policy}
          claims={account.claims}
          onFindAnother={handleFindAnother}
          onFileClaim={() => setView("file")}
          onTrackClaim={handleTrackClaim}
        />
      )}

      {account && view === "file" && (
        <FileClaim
          policy={account.policy}
          onCancel={() => setView("home")}
          onFiled={handleFiled}
        />
      )}

      {account && view === "track" && trackedClaim && (
        <TrackClaim
          claimId={trackedClaim}
          policy={account.policy}
          onBack={() => setView("home")}
        />
      )}

      <footer>Customer app · port 3000 · ClaimDesk</footer>
    </main>
  );
}
