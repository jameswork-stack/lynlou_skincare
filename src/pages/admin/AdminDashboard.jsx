import { useEffect, useMemo, useState, useRef } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Gift, Users, Medal, Trophy, TrendingUp, X, Search, ChevronRight } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/adminDashboard.css";

const RANKS = ["No Rank", "Reseller", "Dealer Tier 2", "Dealer Tier 1", "Distributor"];
const DISPLAY_RANKS = RANKS.filter(rank => rank !== "No Rank");
const memberRank = member => member.rank ?? "No Rank";
const safeMemberPhoto = value =>
  typeof value === "string" &&
  value.length <= 120000 &&
  /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value
    : "";
const packageCents = invite => {
  const price = invite.packagePrice;
  return typeof price === "number" && price >= 0 && Number.isSafeInteger(Math.round(price * 100)) ? Math.round(price * 100) : null;
};
const recordDate = value => {
  const d = value?.toDate?.();
  return d instanceof Date && Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-PH", {timeZone:"Asia/Manila", year:"numeric", month:"short", day:"numeric"}) : "—";
};
const money = cents => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const dayKey = date => {
  const parts = Object.fromEntries(dayFormatter.formatToParts(date).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const shortDay = key => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "UTC" });
const orderCents = order => {
  if (Number.isSafeInteger(order.totalCents) && order.totalCents >= 0) return order.totalCents;
  const value = order.totalPrice;
  return typeof value === "number" && value >= 0 && Number.isSafeInteger(Math.round(value * 100)) ? Math.round(value * 100) : null;
};

function RecordsDialog({ selection, members, packages, onClose }) {
  const dialog = useRef(null);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => { if (el.open) el.close(); };
  }, []);
  const isPackage = selection === "packages";
  const title = isPackage ? "Package Sales Records" : selection === "members" ? "Registered Members" : `${selection} Members`;
  const records = isPackage ? packages : members.filter(m => selection === "members" || memberRank(m) === selection);
  const sorted = [...records].sort((a,b) => ((isPackage ? b.approvedAt : b.createdAt)?.seconds || 0) - ((isPackage ? a.approvedAt : a.createdAt)?.seconds || 0) || a.id.localeCompare(b.id));
  const keyword = search.trim().toLowerCase();
  const rows = sorted.filter(r => (isPackage ? [r.fullName,r.email,r.packageName,r.teamName,r.displayTeamName,r.id, packageCents(r) === null ? "invalid price" : money(packageCents(r))] : [r.name,r.email,r.phoneNumber,memberRank(r),r.teamName,r.displayTeamName,r.blocked ? "Blocked" : "Active"]).some(v => String(v ?? "").toLowerCase().includes(keyword)));
  return <dialog ref={dialog} className="ad-record-dialog" aria-labelledby="ad-record-title" onCancel={e => {e.preventDefault(); onClose();}} onClick={e => {if(e.target === e.currentTarget) onClose();}}>
    <div className="ad-record-panel">
      <header className="ad-record-header"><div><h2 id="ad-record-title">{title}</h2><p>{isPackage ? "Packages selected for approved invitations and directly added members." : "Current registered member information."}</p></div><button type="button" className="ad-record-close" aria-label="Close records" onClick={onClose}><X size={22}/></button></header>
      <div className="ad-record-toolbar"><label className="ad-record-search"><Search size={18}/><input autoFocus type="search" aria-label="Search records" placeholder={isPackage ? "Search member or package..." : "Search name, email, phone or rank..."} value={search} onChange={e=>setSearch(e.target.value)}/></label><span>{rows.length} of {records.length} records</span></div>
      {isPackage && <div className="ad-record-total"><span>{keyword ? "Filtered package sales" : "Total package sales"}</span><strong>{money(rows.reduce((sum,r)=>sum+packageCents(r),0))}</strong></div>}
      <div className="ad-record-scroll"><table><thead>{isPackage ? <tr><th>No.</th><th>Member</th><th>Package</th><th>Team Name</th><th>Date Availed</th><th>Amount</th></tr> : <tr><th>No.</th><th>Full Name</th><th>Email</th><th>Phone Number</th><th>Rank</th><th>Team Name</th><th>Date Registered</th><th>Status</th></tr>}</thead><tbody>
        {!rows.length ? <tr><td colSpan={isPackage ? 6 : 8}>{keyword ? "No matching records." : "No records yet."}</td></tr> : rows.map((r,i)=><tr key={r.id}><td>{i+1}</td>{isPackage ? <><td>{r.fullName || "—"}</td><td>{r.packageName || "—"}</td><td>{r.displayTeamName || r.teamName || "—"}</td><td>{recordDate(r.approvedAt)}</td><td className="ad-record-amount">{packageCents(r) === null ? "Invalid price" : money(packageCents(r))}</td></> : <><td>{r.name || "—"}</td><td>{r.email || "—"}</td><td>{r.phoneNumber || "—"}</td><td>{memberRank(r)}</td><td>{r.displayTeamName || r.teamName || "—"}</td><td>{recordDate(r.createdAt)}</td><td><span className={r.blocked ? "ad-record-blocked" : "ad-record-active"}>{r.blocked ? "Blocked" : "Active"}</span></td></>}</tr>)}
      </tbody></table></div>
      <footer className="ad-record-footer"><button type="button" onClick={onClose}>Close</button></footer>
    </div>
  </dialog>;
}

export default function AdminDashboard() {
  const { role, user } = useAuth();
  const [data, setData] = useState({});
  const [errors, setErrors] = useState({});
  const [today, setToday] = useState(() => dayKey(new Date()));
  const [limit, setLimit] = useState("5");
  const [selection, setSelection] = useState(null);
  useEffect(() => { setSelection(null); }, [role, user?.uid]);
  useEffect(() => {
    const timer = setInterval(() => setToday(dayKey(new Date())), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setData({}); setErrors({});
    if (role !== "admin" || !user?.uid) return;
    const sources = {
      members: query(collection(db, "users"), where("role", "==", "member")),
      orders: query(collection(db, "orders"), where("status", "==", "completed")),
      invites: query(collection(db, "memberInvites"), where("status", "==", "approved")),
    };
    const stops = Object.entries(sources).map(([key, source]) => onSnapshot(source, snapshot => {
      setData(prev => ({ ...prev, [key]: snapshot.docs.map(d => ({ ...d.data(), id: d.id })) }));
      setErrors(prev => ({ ...prev, [key]: "" }));
    }, err => {
      console.error(`Dashboard ${key}:`, err);
      setErrors(prev => ({ ...prev, [key]: `Unable to load ${key}. Check your connection and Firestore permissions.` }));
    }));
    return () => stops.forEach(stop => stop());
  }, [role, user?.uid]);

  const report = useMemo(() => {
    const members = data.members || [], orders = data.orders || [];
    // Match Manage Member and Sales: direct registrations are leaders even with zero downlines.
    const memberById = new Map(members.map(m => [m.id, m]));
    const approvedInvites = (data.invites || []).filter(r => r.status === "approved");
    const invitedMemberIds = new Set(approvedInvites.map(r => r.memberUid || r.id));
    const inviterByMember = new Map();
    for (const m of members) {
      if (memberById.has(m.inviterId) && m.inviterId !== m.id) {
        inviterByMember.set(m.id, m.inviterId);
      }
    }
    for (const r of approvedInvites) {
      const id = r.memberUid || r.id;
      if (memberById.has(id) && memberById.has(r.inviterId) &&
          id !== r.inviterId && !inviterByMember.has(id)) {
        inviterByMember.set(id, r.inviterId);
      }
    }
    const leaderIds = new Set(inviterByMember.values());
    for (const m of members) {
      if (!m.inviterId && !m.inviteRequestId && !invitedMemberIds.has(m.id)) {
        leaderIds.add(m.id);
      }
    }
    const displayTeamName = (m, fallback) => m && leaderIds.has(m.id)
      ? `${m.name || "Unknown member"} (leader)`
      : (m?.teamName || fallback || "—");
    const memberRows = members.map(m => ({ ...m, displayTeamName: displayTeamName(m) }));
    // Keep directly added member packages separate from approved invitation records.
    const invitationPackages = (data.invites || []).filter(invite =>
      invite.status === "approved" && typeof invite.packageId === "string" && invite.packageId
    );
    const invitationMemberIds = new Set(invitationPackages
      .map(invite => invite.memberUid)
      .filter(id => typeof id === "string" && id));
    const directPackages = members
      .filter(member => typeof member.packageId === "string" &&
        member.packageId &&
        !member.inviteRequestId &&
        !invitationMemberIds.has(member.id))
      .map(member => ({
        id: `direct-package-${member.id}`,
        memberUid: member.id,
        fullName: member.name,
        packageId: member.packageId,
        packageName: member.packageName,
        packagePrice: member.packagePrice,
        email: member.email,
        teamName: member.teamName,
        approvedAt: member.createdAt,
      }));
    let packageSales = 0, packageCount = 0, invalidPackages = 0;
    const packages = [];
    for (const record of [...invitationPackages, ...directPackages]) {
      const cents = packageCents(record);
      const linkedMember = memberById.get(record.memberUid || record.id);
      packages.push({ ...record, displayTeamName: displayTeamName(linkedMember, record.teamName) });
      packageCount++;
      if (cents === null) {
        invalidPackages++;
        continue;
      }
      packageSales += cents;
    }
    const daily = new Map();
    const end = Date.parse(`${today}T00:00:00Z`);
    for (let i = 29; i >= 0; i--) daily.set(new Date(end - i * 86400000).toISOString().slice(0, 10), 0);
    const personal = new Map();
    let total = 0, invalid = 0, undated = 0, recentOrders = 0;
    for (const order of orders) {
      const cents = orderCents(order);
      const row = personal.get(order.memberId) || { cents: 0, orders: 0 };
      row.orders++; row.cents += cents ?? 0; personal.set(order.memberId, row);
      if (cents === null) invalid++; else total += cents;
      const date = order.completedAt?.toDate?.();
      if (!(date instanceof Date) || !Number.isFinite(date.getTime())) { undated++; continue; }
      const key = dayKey(date);
      if (daily.has(key)) { daily.set(key, daily.get(key) + (cents ?? 0)); recentOrders++; }
    }
    const days = [...daily].map(([key, cents]) => ({ key, cents }));
    const counts = Object.fromEntries(RANKS.map(rank => [rank, 0]));
    let unknownRanks = 0;
    const leaderboard = members.map(m => {
      const rank = m.rank ?? "No Rank";
      if (RANKS.includes(rank)) counts[rank]++; else unknownRanks++;
      return { ...m, rank, ...(personal.get(m.id) || { cents: 0, orders: 0 }) };
    }).filter(m => m.cents > 0).sort((a,b) => b.cents - a.cents || String(a.name || "").localeCompare(String(b.name || "")) || a.id.localeCompare(b.id));
    return { packages, members: memberRows, packageSales, packageCount, invalidPackages, total, invalid, undated, recentOrders, days, recentTotal: days.reduce((sum,d) => sum+d.cents,0), counts, unknownRanks, leaderboard, memberCount: members.length, orderCount: orders.length };
  }, [data, today]);
  const error = Object.values(errors).filter(Boolean).join(" ");
  const loading = !data.members || !data.orders || !data.invites;
  const max = Math.max(1, ...report.days.map(d => d.cents));
  const chartMax = Math.max(100, Math.ceil(max / 400) * 400);
  const leaders = limit === "all" ? report.leaderboard : report.leaderboard.slice(0, Number(limit));
  if (role !== "admin") return null;
  return <div className="ad-dashboard">
    {error ? <div className="ad-warning" role="alert">{error}</div> : loading ? <p role="status">Loading dashboard...</p> : <>
      {!!(report.invalidPackages || report.invalid || report.undated || report.unknownRanks) && <div className="ad-warning" role="status">{report.invalidPackages > 0 && <p>{report.invalidPackages} package record(s) have invalid prices and are excluded from package sales.</p>}{report.invalid > 0 && <p>{report.invalid} completed order(s) have invalid sales amounts and are excluded from monetary totals.</p>}{report.undated > 0 && <p>{report.undated} completed order(s) have no valid completion date; excluded from the 30-day chart.</p>}{report.unknownRanks > 0 && <p>{report.unknownRanks} member(s) have an unrecognized rank.</p>}</div>}
      <div className="ad-summary ad-package-summary">
        <article className="ad-click-card"><button type="button" className="ad-summary-trigger" onClick={()=>setSelection("packages")} aria-haspopup="dialog"><Gift/><div><span>Total Package Sales</span><strong>{money(report.packageSales)}</strong><small>{report.packageCount} availed packages · All time</small><small className="ad-view-records">View records <ChevronRight size={14}/></small></div></button></article>
        <article className="ad-click-card"><button type="button" className="ad-summary-trigger" onClick={()=>setSelection("members")} aria-haspopup="dialog"><Users/><div><span>Total Downlines</span><strong>{report.memberCount}</strong><small>All registered members</small><small className="ad-view-records">View members <ChevronRight size={14}/></small></div></button></article>
      </div>
      <section className="ad-card"><h2 className="ad-ribbon"><Medal size={21}/> My Organization (Downlines)</h2><p>Total members by rank · Select a rank to view members</p><div className="ad-ranks ad-click-ranks">{DISPLAY_RANKS.map(rank=><button type="button" key={rank} aria-haspopup="dialog" onClick={()=>setSelection(rank)} className={`ad-rank ad-rank-${RANKS.indexOf(rank)}`}><Medal size={24}/><span>{rank}</span><strong>{report.counts[rank]}</strong><small>{report.memberCount ? (report.counts[rank]/report.memberCount*100).toFixed(1) : "0.0"}% of downlines</small><div className="ad-rank-track"><div style={{width:`${report.memberCount?report.counts[rank]/report.memberCount*100:0}%`}}/></div><small className="ad-view-records">View members <ChevronRight size={14}/></small></button>)}</div>{report.counts["No Rank"] > 0 && <p className="ad-note">{report.counts["No Rank"]} legacy member(s) without a rank are included in Total Downlines.</p>}</section>
      <section className="ad-card">
        <div className="ad-section-header"><div><h2><TrendingUp size={21}/> Sales Overview</h2><p>Last 30 days · {shortDay(report.days[0].key)} – {shortDay(today)} · Philippine time</p></div><div className="ad-period-total"><small>30-day sales · {report.recentOrders} orders</small><strong>{money(report.recentTotal)}</strong></div></div>
        <div className="ad-chart-scroll"><div className="ad-chart" role="group" aria-label="Daily completed sales for the last 30 days">
          <div className="ad-axis">{[1,.75,.5,.25,0].map(t => <span key={t}>{money(chartMax*t)}</span>)}</div>
          <div className="ad-plot"><div className="ad-gridlines" aria-hidden="true">{[0,1,2,3,4].map(i=><div key={i}/>)}</div><div className="ad-bars">{report.days.map((d,i)=><div className="ad-day" key={d.key}><div className="ad-bar-track"><div className="ad-bar" tabIndex={0} aria-label={`${shortDay(d.key)}: ${money(d.cents)}`} style={{height:`${d.cents/chartMax*100}%`,minHeight:d.cents>0?2:0}}><span className="ad-tooltip">{shortDay(d.key)}: {money(d.cents)}</span></div></div><span className="ad-day-label">{i%5===0||i===29?shortDay(d.key):""}</span></div>)}</div></div>
        </div></div>
        <details className="ad-daily-details"><summary>View daily sales values</summary><div className="ad-daily-values">{report.days.map(d=><div key={d.key}><span>{shortDay(d.key)}</span><strong>{money(d.cents)}</strong></div>)}</div></details>
      </section>
      <section className="ad-card"><div className="ad-section-header"><div><h2><Trophy size={21}/> Top Highest Downlines Sales</h2><p>Ranked by all-time personal completed sales.</p></div><select aria-label="Leaderboard limit" value={limit} onChange={e=>setLimit(e.target.value)}><option value="5">Top 5</option><option value="10">Top 10</option><option value="all">All selling members</option></select></div><div className="ad-leader-list">{leaders.length ? leaders.map((m,i)=>{const photo=safeMemberPhoto(m.profilePhoto);return <article className="ad-leader-row" key={m.id}><span className="ad-leader-avatar" aria-hidden="true">{(m.name || "M").charAt(0).toUpperCase()}{photo && <img src={photo} alt="" onError={e=>{e.currentTarget.style.display="none";}}/>}</span><div className="ad-leader-info"><strong>{i+1}. {m.name || "Unnamed member"}</strong><span className="ad-rank-badge">{m.rank}</span><small>{m.blocked ? "Blocked" : "Active"} · {m.orders} completed orders{m.teamName ? ` · Team ${m.teamName}` : ""}</small></div><div className="ad-leader-sales"><strong>{money(m.cents)}</strong><small>Personal sales</small></div></article>;}) : <p>No members with completed sales yet.</p>}</div><p className="ad-note">Showing {leaders.length} of {report.leaderboard.length} members with positive completed sales.</p></section>
      {selection && <RecordsDialog key={selection} selection={selection} members={report.members} packages={report.packages} onClose={()=>setSelection(null)}/>}
    </>}
  </div>;
}
