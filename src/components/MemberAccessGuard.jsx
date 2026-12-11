import { useEffect, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";

// Mount once around the app's Routes (inside BrowserRouter and AuthProvider).
export default function MemberAccessGuard({ children }) {
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let stopProfile = () => {}, active = true, generation = 0;
    const stopAuth = onAuthStateChanged(auth, user => {
      stopProfile();
      const current = ++generation;
      setReady(false);
      if (!user) { setReady(true); return; }
      setMessage("");
      const deny = async reason => {
        if (!active || current !== generation) return;
        setReady(false); setMessage(reason);
        try { await signOut(auth); } catch { setMessage("Access denied. Close the application and sign in again."); }
      };
      stopProfile = onSnapshot(doc(db, "users", user.uid), { includeMetadataChanges: true }, snapshot => {
        if (!active || current !== generation) return;
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) { setReady(false); setMessage("Waiting for server account verification..."); return; }
        const profile = snapshot.data();
        if (!snapshot.exists() || !["admin", "member"].includes(profile?.role)) { void deny("Account profile not found or access removed."); return; }
        if (profile.role === "member" && profile.blocked === true) { void deny("Your account has been blocked. Contact the administrator."); return; }
        setMessage(""); setReady(true);
      }, () => { void deny("Unable to verify your account. Sign in again or contact the administrator."); });
    });
    return () => { active = false; generation++; stopProfile(); stopAuth(); };
  }, []);
  if (!ready) return <div role="status" style={{padding:24}}>{message || "Checking account access..."}</div>;
  return <>{message && <div role="alert" style={{padding:12,color:"#b91c1c",background:"#fff2f7"}}>{message}</div>}{children}</>;
}
