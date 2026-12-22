import { useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { enableMemberRewardPush, disableMemberRewardPush, hasMemberRewardPush } from "../../utils/memberRewardPush";

export default function MemberRewardPush({ user }) {
  const [enabled, setEnabled] = useState(() => hasMemberRewardPush(user.uid));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function change() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (enabled) {
        await disableMemberRewardPush(user.uid);
        setEnabled(false);
        setMessage("Notifications disabled on this device.");
      } else {
        await enableMemberRewardPush(user.uid);
        setEnabled(true);
        setMessage("Reward notifications enabled on this device.");
      }
    } catch (err) {
      console.error("Member reward notification setup:", err.code || err.name);
      setMessage(err.code === "permission-denied" ? "Cannot register this device. Check the new Firestore rule." : err.message || "Unable to change notifications.");
    } finally { setBusy(false); }
  }
  return <div style={{ marginBottom: 18 }}>
    <button type="button" className="rw-push-button" style={{ display: "inline-flex", alignItems: "center", gap: 8, border: "1px solid #e8d3a2", borderRadius: 9, padding: "10px 14px", background: "#fff3ce", color: "#805322", fontWeight: 600, cursor: busy ? "wait" : "pointer" }} disabled={busy} onClick={change}>
      {enabled ? <BellOff size={18}/> : <Bell size={18}/>}
      {busy ? "Please wait..." : enabled ? "Disable Notifications" : "Enable Notifications"}
    </button>
    {message && <p role="status" style={{maxWidth:250, fontSize:12, marginTop:6}}>{message}</p>}
  </div>;
}
