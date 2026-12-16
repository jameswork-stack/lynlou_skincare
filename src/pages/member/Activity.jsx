import { useEffect, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { ClipboardList, Eye, EyeOff, Search } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import {
  ACTIVITY_READ_STATE_EVENT,
  activityReadStorageKey,
  getViewedActivityIds,
  markActivityViewed,
} from "../../utils/activityReadState";
import "../../styles/memberActivity.css";

const formatDate = value => value?.toDate?.().toLocaleDateString("en-PH", {
  timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric"
}) || "";

export default function Activity() {
  const { user, role } = useAuth();
  const [state, setState] = useState(null);
  const [search, setSearch] = useState("");
  const [viewedState, setViewedState] = useState(null);
  const [expandedState, setExpandedState] = useState({ uid: null, ids: new Set() });
  const [readError, setReadError] = useState(null);

  useEffect(() => {
    setState(null);
    setSearch("");
    if (role !== "member" || !user?.uid) return;
    const uid = user.uid;
    let active = true;
    const unsubscribe = onSnapshot(collection(db, "activities"), snapshot => {
      if (!active) return;
      const records = snapshot.docs.map(d => ({ ...d.data(), id: d.id }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0) || a.id.localeCompare(b.id));
      setState({ uid, records, error: "" });
      setViewedState({ uid, ids: getViewedActivityIds(uid) });
    }, err => {
      if (!active) return;
      console.error("Activity loading error:", err);
      setState({ uid, records: [], error: err.code === "permission-denied"
        ? "Unable to view activities. Ask your administrator to update Firestore rules."
        : "Unable to load activities. Please check your connection." });
    });
    const refreshViewedState = event => {
      if (event.detail?.uid === uid) {
        setViewedState({ uid, ids: getViewedActivityIds(uid) });
      }
    };
    const refreshFromStorage = event => {
      if (event.key === activityReadStorageKey(uid)) {
        setViewedState({ uid, ids: getViewedActivityIds(uid) });
      }
    };
    window.addEventListener(ACTIVITY_READ_STATE_EVENT, refreshViewedState);
    window.addEventListener("storage", refreshFromStorage);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener(ACTIVITY_READ_STATE_EVENT, refreshViewedState);
      window.removeEventListener("storage", refreshFromStorage);
    };
  }, [user?.uid, role]);

  if (role !== "member" || !user?.uid) return null;
  const current = state?.uid === user.uid ? state : null;
  const viewedIds = viewedState?.uid === user.uid ? viewedState.ids : new Set();
  const expandedIds = expandedState.uid === user.uid ? expandedState.ids : new Set();
  const keyword = search.trim().toLowerCase();
  const records = (current?.records || []).filter(record =>
    [record.activityName, record.activityDetails].some(value => String(value ?? "").toLowerCase().includes(keyword)));
  const toggleActivity = record => {
    const nextExpanded = new Set(expandedIds);
    if (nextExpanded.has(record.id)) nextExpanded.delete(record.id);
    else nextExpanded.add(record.id);
    setExpandedState({ uid: user.uid, ids: nextExpanded });

    if (!viewedIds.has(record.id)) {
      try {
        setViewedState({ uid: user.uid, ids: markActivityViewed(user.uid, record.id) });
        setReadError(null);
      } catch {
        setReadError({
          uid: user.uid,
          message: "Unable to save this activity as viewed. Check your browser storage settings.",
        });
      }
    }
  };

  return (
    <div className="ma-page">
      <header className="ma-header">
        <h1>Activity</h1>
        <p>View the latest Lynlou Skin Essentials activities.</p>
      </header>
      {readError?.uid === user.uid && <p className="ma-error" role="alert">{readError.message}</p>}
      <label className="ma-search">
        <Search size={20} aria-hidden="true" />
        <input type="search" aria-label="Search activities" placeholder="Search activities..." value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      {!current ? <p className="ma-empty" role="status">Loading activities...</p>
        : current.error ? <p className="ma-empty ma-error" role="alert">{current.error}</p>
        : !records.length ? <p className="ma-empty">{keyword ? "No matching activities." : "No activities posted yet."}</p>
        : <div className="ma-list">
          {records.map(record => {
            const expanded = expandedIds.has(record.id);
            const isUnread = !viewedIds.has(record.id);
            return <article className="ma-card" key={record.id}>
            <header className="ma-card-header">
              <div className="ma-icon"><ClipboardList size={24} aria-hidden="true" /></div>
              <div className="ma-title">
                <div className="ma-title-row" style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <h2 style={{ margin: 0, overflowWrap: "anywhere", minWidth: 0 }}>{record.activityName || "Untitled activity"}</h2>
                  {isUnread && <span className="ma-unread-badge" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "4px 9px", borderRadius: 20, background: "#b80961", color: "#ffffff", fontSize: 10, fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.3 }}>Unread</span>}
                </div>
                <p>Posted by Admin{formatDate(record.createdAt) && ` · ${formatDate(record.createdAt)}`}</p>
              </div>
              <button
                type="button"
                className="ma-view-btn"
                aria-expanded={expanded}
                onClick={() => toggleActivity(record)}
              >
                {expanded ? <><EyeOff size={16} /> Hide</> : <><Eye size={16} /> View</>}
              </button>
            </header>
            {expanded && <p className="ma-details">{record.activityDetails}</p>}
          </article>;
          })}
        </div>}
    </div>
  );
}
