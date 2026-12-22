import { useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { enableAdminPush, disableAdminPush, hasAdminPush } from "../../utils/adminInvitePush";

export default function AdminInvitePush({ user }) {
  const [enabled, setEnabled] = useState(() => hasAdminPush(user.uid));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function change() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (enabled) {
        await disableAdminPush(user.uid);
        setEnabled(false);
        setMessage("Notifications disabled on this device.");
      } else {
        await enableAdminPush(user.uid);
        setEnabled(true);
        setMessage("New invitation notifications enabled on this device.");
      }
    } catch (err) {
      console.error("Admin notification setup:", err.code || err.name);
      setMessage(err.code === "permission-denied" ? "Cannot register this device. Check the new Firestore rule." : err.message || "Unable to change notifications.");
    } finally { setBusy(false); }
  }
  return <div>
    <button type="button" className="add-member-btn" disabled={busy} onClick={change}>
      {enabled ? <BellOff size={18}/> : <Bell size={18}/>}
      {busy ? "Please wait..." : enabled ? "Disable Notifications" : "Enable Notifications"}
    </button>
    {message && <p role="status" style={{maxWidth:250, fontSize:12, marginTop:6}}>{message}</p>}
  </div>;
}
