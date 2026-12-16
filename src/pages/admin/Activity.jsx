import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { collection, onSnapshot, addDoc, doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { Plus, Search, MoreVertical, Pencil, Trash2, X, ClipboardList } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/activity.css";

const initialForm = { activityName: "", activityDetails: "" };
export default function Activity() {
  const { user, role } = useAuth();
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(initialForm);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    setRecords([]); setListError(""); setLoading(true);
    setShowForm(false); setMenu(null); setEditing(null); setForm(initialForm); setError(""); setNotice("");
    if (role !== "admin" || !user?.uid) { setLoading(false); return; }
    return onSnapshot(collection(db, "activities"), snapshot => {
      setRecords(snapshot.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
      setLoading(false); setListError("");
    }, err => { console.error(err); setRecords([]); setLoading(false); setListError("Unable to load activities. Check Firestore rules and connection."); });
  }, [role, user?.uid]);
  useEffect(() => {
    if (!menu && !showForm) return;
    const closeMenu = () => setMenu(null);
    const key = e => { if (e.key === "Escape") { closeMenu(); if (!busy.current) setShowForm(false); } };
    window.addEventListener("click", closeMenu); window.addEventListener("scroll", closeMenu, true); window.addEventListener("resize", closeMenu); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("click", closeMenu); window.removeEventListener("scroll", closeMenu, true); window.removeEventListener("resize", closeMenu); window.removeEventListener("keydown", key); };
  }, [menu, showForm]);
  const openForm = (record = null) => {
    if (busy.current) return;
    setMenu(null); setEditing(record); setForm(record ? { activityName: record.activityName, activityDetails: record.activityDetails } : initialForm); setError(""); setNotice(""); setShowForm(true);
  };
  const closeForm = () => { if (!busy.current) setShowForm(false); };
  const checkRecord = async (tx, ref, record) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || snap.data().activityName !== record.activityName || snap.data().activityDetails !== record.activityDetails) throw new Error("ACTIVITY_CHANGED");
  };
  const fail = err => err.message === "ACTIVITY_CHANGED" ? "This activity changed. Close the form and review the latest record." : err.code === "permission-denied" ? "Permission denied. Check your activity Firestore rules." : "Unable to confirm changes. Check the activity list before retrying.";
  const save = async e => {
    e.preventDefault(); if (busy.current || role !== "admin" || !user?.uid) return;
    const activityName = form.activityName.trim(), activityDetails = form.activityDetails.trim();
    if (!activityName || activityName.length > 150 || !activityDetails || activityDetails.length > 5000) { setError("Enter a name and details within the allowed lengths."); return; }
    busy.current = true; setSaving(true); setError(""); setNotice("");
    try {
      if (editing) {
        const ref = doc(db, "activities", editing.id);
        await runTransaction(db, async tx => { await checkRecord(tx, ref, editing); tx.update(ref, { activityName, activityDetails, updatedAt: serverTimestamp() }); });
      } else await addDoc(collection(db, "activities"), { activityName, activityDetails, createdBy: user.uid, createdAt: serverTimestamp() });
      setNotice(editing ? "Activity updated." : "Activity added."); setShowForm(false); setForm(initialForm); setEditing(null);
    } catch (err) { console.error(err); setError(fail(err)); } finally { busy.current = false; setSaving(false); }
  };
  const remove = async record => {
    setMenu(null); if (busy.current || role !== "admin" || !user?.uid || !window.confirm(`Delete ${record.activityName}?`)) return;
    busy.current = true; setSaving(true); setError(""); setNotice("");
    try { const ref = doc(db, "activities", record.id); await runTransaction(db, async tx => { await checkRecord(tx, ref, record); tx.delete(ref); }); setNotice("Activity deleted."); }
    catch (err) { console.error(err); setError(fail(err)); } finally { busy.current = false; setSaving(false); }
  };
  const toggleMenu = (e, record) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu(old => old?.id === record.id ? null : { id: record.id, left: Math.max(8, Math.min(r.right-156, window.innerWidth-164)), top: Math.max(8, Math.min(r.bottom+4, window.innerHeight-112)) }); };
  const visible = records.filter(r => [r.activityName, r.activityDetails].some(v => String(v || "").toLowerCase().includes(search.trim().toLowerCase())));
  const selected = records.find(r => r.id === menu?.id);
  if (role !== "admin" || !user?.uid) return null;
  return <div className="activity-page">
    <header className="act-header"><div><h1>Activity</h1><p>Create and manage Lynlou activities.</p></div><button className="act-primary" disabled={saving || showForm} onClick={() => openForm()}><Plus size={19}/> Add Activity</button></header>
    {notice && <p className="act-notice" role="status">{notice}</p>}
    {!showForm && error && <p className="act-error" role="alert">{error}</p>}
    <section className="act-card"><div className="act-header"><div><h2><ClipboardList size={20}/> Activity List</h2><p>{records.length} activities</p></div><label className="act-search"><Search size={18}/><input aria-label="Search activities" placeholder="Search activities..." value={search} onChange={e => setSearch(e.target.value)}/></label></div>
      <div className="act-table-wrap"><table><thead><tr><th>No.</th><th>Activity Name</th><th>Activity Details</th><th>Date Created</th><th>Action</th></tr></thead><tbody>
        {loading || listError || !visible.length ? <tr><td colSpan={5} className="act-empty">{loading ? "Loading activities..." : listError || "No activities found."}</td></tr> : visible.map((record,i) => <tr key={record.id}><td>{i+1}</td><td><strong>{record.activityName}</strong></td><td className="act-details">{record.activityDetails}</td><td>{record.createdAt?.toDate?.().toLocaleDateString("en-PH", { timeZone: "Asia/Manila" }) || "—"}</td><td><button className="act-dots" disabled={saving || showForm} aria-label={`Actions for ${record.activityName}`} aria-expanded={menu?.id === record.id} onClick={e => toggleMenu(e,record)}><MoreVertical size={20}/></button></td></tr>)}
      </tbody></table></div>
    </section>
    {selected && createPortal(<div className="act-menu" style={{left:menu.left,top:menu.top}} onClick={e=>e.stopPropagation()}><button onClick={()=>openForm(selected)}><Pencil size={16}/> Edit</button><button className="act-delete" onClick={()=>remove(selected)}><Trash2 size={16}/> Delete</button></div>,document.body)}
    {showForm && createPortal(<div className="act-overlay" onClick={closeForm}><section className="act-modal" role="dialog" aria-modal="true" aria-labelledby="act-title" onClick={e=>e.stopPropagation()}><header className="act-header"><h2 id="act-title">{editing ? "Edit Activity" : "Add Activity"}</h2><button className="act-dots" disabled={saving} aria-label="Close" onClick={closeForm}><X size={22}/></button></header><form onSubmit={save}>
      {error && <p className="act-error" role="alert">{error}</p>}
      <label htmlFor="act-name">Activity Name *</label><input id="act-name" autoFocus required maxLength={150} disabled={saving} value={form.activityName} onChange={e=>setForm(f=>({...f,activityName:e.target.value}))} placeholder="Enter activity name"/>
      <label htmlFor="act-details">Activity Details *</label><textarea id="act-details" required maxLength={5000} rows={6} disabled={saving} value={form.activityDetails} onChange={e=>setForm(f=>({...f,activityDetails:e.target.value}))} placeholder="Enter activity details"/>
      <footer><button type="button" className="act-secondary" disabled={saving} onClick={closeForm}>Cancel</button><button className="act-primary" type="submit" disabled={saving}>{saving ? "Saving..." : editing ? "Save Changes" : "Save Activity"}</button></footer>
    </form></section></div>,document.body)}
  </div>;
}
