import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Gift, CalendarDays, Trophy } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import { markRewardsViewed } from "../../utils/rewardReadState";
import "../../styles/rewards.css";
import MemberRewardPush from "./MemberRewardPush";

export default function Rewards() {
  const { user, role } = useAuth();
  const uid = user?.uid;
  const [result, setResult] = useState({ uid: null, rewards: [], loading: true, error: "" });
  useEffect(() => {
    if (!uid || role !== "member") return;
    setResult({ uid, rewards: [], loading: true, error: "" });
    let active = true;
    const stop = onSnapshot(query(collection(db, "rewards"), where("memberId", "==", uid)), snapshot => {
      if (!active) return;
      const rewards = snapshot.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setResult({ uid, rewards, loading: false, error: "" });
    }, err => {
      if (!active) return;
      console.error("Rewards listener:", err);
      setResult({ uid, rewards: [], loading: false, error: "Unable to load rewards. Check your connection or ask the administrator to check access permissions." });
    });
    return () => { active = false; stop(); };
  }, [uid, role]);

  // Mark only successfully loaded rewards while this page is visible.
  // New rewards received while this page is open are read when displayed.
  useEffect(() => {
    if (!uid || role !== "member" || result.uid !== uid || result.loading || result.error) return;
    const markVisibleRewards = () => {
      if (document.visibilityState === "visible") {
        markRewardsViewed(uid, result.rewards.map(reward => reward.id));
      }
    };
    markVisibleRewards();
    document.addEventListener("visibilitychange", markVisibleRewards);
    return () => document.removeEventListener("visibilitychange", markVisibleRewards);
  }, [uid, role, result]);

  const valid = !!uid && role === "member";
  const current = valid && result.uid === uid;
  const rewards = current ? result.rewards : [];
  const loading = valid && (!current || result.loading);
  const error = current ? result.error : "";
  const formatDate = timestamp => timestamp?.toDate?.().toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Manila" }) || "—";
  return (
    <div className="rewards-page">
      <h1 className="page-title">Rewards</h1>
      <p className="rw-subtitle">View your rewards from Lynlou Skin Essentials.</p>
      {valid && <MemberRewardPush key={uid} user={user} />}
      <section className="rw-summary">
        <div className="rw-summary-content"><span className="rw-icon"><Trophy size={28}/></span><div><p>Total Rewards</p><strong>{loading || error || !valid ? "—" : rewards.length}</strong></div></div>
      </section>
      <section className="rw-list"><h2>My Rewards</h2>
        {!valid ? <p className="rw-empty">Sign in with a member account to view rewards.</p> : loading ? <p className="rw-empty" role="status">Loading rewards...</p> : error ? <p className="rw-empty" role="alert">{error}</p> : !rewards.length ? <p className="rw-empty">No rewards yet. Rewards assigned by the administrator will appear here.</p> : <div className="rw-grid">{rewards.map(reward => <article className="rw-card" key={reward.id}>
          <span className="rw-icon"><Gift size={25}/></span><div className="rw-content"><h3>{reward.rewardName}</h3><p>{reward.rewardDetails}</p><span className="rw-date"><CalendarDays size={15}/> Awarded: {formatDate(reward.createdAt)}</span></div>
        </article>)}</div>}
      </section>
      <img
        className="rw-banner"
        src="/lynlou-rewards-banner.png"
        alt="Lynlou Skin Essentials personal and group sales rewards"
      />
    </div>
  );
}
