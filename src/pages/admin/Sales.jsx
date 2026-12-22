import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Gift, ShoppingBag, Wallet, Search, ChevronDown, ChevronUp } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/sales.css";

const money = cents => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const orderCents = order => Number.isSafeInteger(order.totalCents) && order.totalCents >= 0 ? order.totalCents : typeof order.totalPrice === "number" && Number.isSafeInteger(Math.round(order.totalPrice * 100)) && order.totalPrice >= 0 ? Math.round(order.totalPrice * 100) : null;
const packageCents = invite => typeof invite.packagePrice === "number" && Number.isSafeInteger(Math.round(invite.packagePrice * 100)) && invite.packagePrice >= 0 ? Math.round(invite.packagePrice * 100) : null;
const emptyTotals = () => ({ cents: 0, orderCents: 0, packageCents: 0, orders: [], packages: [], invalid: 0 });
const dateLabel = stamp => stamp?.toDate?.().toLocaleDateString("en-PH", { timeZone: "Asia/Manila" }) || "—";
const rank = member => member.rank ?? "No Rank";

export default function Sales() {
  const { role, user } = useAuth();
  const [data, setData] = useState({});
  const [errors, setErrors] = useState({});
  const [activeView, setActiveView] = useState("members");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);
  useEffect(() => {
    setData({}); setErrors({}); setExpanded(null); setActiveView("members"); setFilter("all"); setSearch("");
    if (role !== "admin" || !user?.uid) return;
    const sources = {
      members: query(collection(db, "users"), where("role", "==", "member")),
      orders: query(collection(db, "orders"), where("status", "==", "completed")),
      invites: query(collection(db, "memberInvites"), where("status", "==", "approved")),
    };
    const unsubscribers = Object.entries(sources).map(([key, source]) => onSnapshot(source, snapshot => {
      setData(prev => ({ ...prev, [key]: snapshot.docs.map(d => ({ ...d.data(), id: d.id })) }));
      setErrors(prev => ({ ...prev, [key]: "" }));
    }, err => {
      console.error(`Sales ${key}:`, err);
      setErrors(prev => ({ ...prev, [key]: `Unable to load ${key}. Check connection and Firestore permissions.` }));
    }));
    return () => unsubscribers.forEach(unsubscribe => unsubscribe());
  }, [role, user?.uid]);

  const report = useMemo(() => {
    const members = data.members || [], orders = data.orders || [], invites = data.invites || [];
    const byId = new Map(members.map(m => [m.id, m]));
    const inviter = new Map();
    members.forEach(m => { if (byId.has(m.inviterId) && m.inviterId !== m.id) inviter.set(m.id, m.inviterId); });
    invites.forEach(r => { const id = r.memberUid || r.id; if (byId.has(id) && byId.has(r.inviterId) && id !== r.inviterId && !inviter.has(id)) inviter.set(id, r.inviterId); });
    // Only members created directly by the admin qualify as leaders.
    const approvedInviteByMember = new Map(invites
      .filter(r => r.status === "approved")
      .map(r => [r.memberUid || r.id, r]));
    const directLeaderIds = new Set(members
      .filter(m => !m.inviterId && !m.inviteRequestId && !approvedInviteByMember.has(m.id))
      .map(m => m.id));
    const teamNameFor = m => {
      if (directLeaderIds.has(m.id)) return `${m.name || "Unknown member"} (leader)`;
      const approvedInvite = approvedInviteByMember.get(m.id);
      return m.teamName || approvedInvite?.teamName ||
        byId.get(inviter.get(m.id) || m.inviterId || approvedInvite?.inviterId)?.name || "—";
    };
    const groups = new Map();
    inviter.forEach((leader, id) => { if (!groups.has(leader)) groups.set(leader, []); groups.get(leader).push(id); });
    const totals = new Map();
    let gross = 0, invalid = 0, orderGross = 0, packageGross = 0, invalidPackages = 0;
    for (const order of orders) {
      const cents = orderCents(order);
      if (cents === null) invalid++;
      else { gross += cents; orderGross += cents; }
      const id = typeof order.memberId === "string" && order.memberId ? order.memberId : "__unknown__";
      if (!totals.has(id)) totals.set(id, emptyTotals());
      const row = totals.get(id);
      row.orders.push(order); row.cents += cents ?? 0; row.orderCents += cents ?? 0; row.invalid += cents === null ? 1 : 0;
    }
    // Use historical registration snapshots, never the current catalog price.
    const invitedPackages = invites.filter(r => r.status === "approved" && (r.packageId || r.packageName || r.packagePrice != null))
      .map(r => ({ ...r, source: "Approved invitation" }));
    const invitedMemberIds = new Set(invitedPackages.map(r => r.memberUid).filter(Boolean));
    const directPackages = members.filter(m =>
      typeof m.packageId === "string" && m.packageId.trim() &&
      !m.inviteRequestId && !m.inviterId && !invitedMemberIds.has(m.id)
    ).map(m => ({
      id: `direct-package-${m.id}`,
      memberUid: m.id,
      fullName: m.name,
      email: m.email,
      packageId: m.packageId,
      packageName: m.packageName,
      packagePrice: m.packagePrice,
      approvedAt: m.createdAt,
      memberNumber: m.memberNumber,
      source: "Direct admin registration",
    }));
    const packages = [...invitedPackages, ...directPackages];
    for (const invite of packages) {
      const cents = packageCents(invite);
      if (cents === null) invalidPackages++;
      else { gross += cents; packageGross += cents; }
      const id = invite.memberUid || invite.id;
      if (!totals.has(id)) totals.set(id, emptyTotals());
      const row = totals.get(id);
      row.packages.push(invite);
      row.cents += cents ?? 0;
      row.packageCents += cents ?? 0;
    }
    const personal = id => totals.get(id) || emptyTotals();
    const individual = members.map(m => ({ ...m, ...personal(m.id), historical: false, displayTeamName: teamNameFor(m) }));
    totals.forEach((t, id) => { if (!byId.has(id)) individual.push({ id, name: t.orders[0]?.memberName || t.packages[0]?.fullName || "Unknown member", email: t.orders[0]?.memberEmail || t.packages[0]?.email || "", historical: true, ...t }); });
    const teams = members.filter(m => directLeaderIds.has(m.id) || groups.has(m.id)).map(m => {
      const children = (groups.get(m.id) || []).map(id => ({ ...byId.get(id), ...personal(id) }));
      const own = personal(m.id);
      const teamCents = children.reduce((sum, c) => sum + c.cents, 0);
      return { ...m, own, children, teamCents, cents: own.cents + teamCents, orders: [...own.orders, ...children.flatMap(c => c.orders)], packages: [...own.packages, ...children.flatMap(c => c.packages)], packageCents: own.packageCents + children.reduce((sum, c) => sum + c.packageCents, 0) };
    });
    return { individual, teams: teams.filter(m => directLeaderIds.has(m.id)), invitedTeams: teams.filter(m => !directLeaderIds.has(m.id)), directLeaderIds, gross, invalid, orders, members, packages, orderGross, packageGross, invalidPackages };
  }, [data]);
  const error = Object.values(errors).filter(Boolean).join(" ");
  const loading = !data.members || !data.orders || !data.invites;
  const isTeamView = filter !== "all";
  const rows = (filter === "all" ? report.individual : filter === "teams" ? report.teams : report.invitedTeams).filter(m => [m.name, m.email, m.displayTeamName || m.teamName, rank(m)].some(v => String(v || "").toLowerCase().includes(search.trim().toLowerCase()))).sort((a,b) => b.cents - a.cents || String(a.name || "").localeCompare(String(b.name || "")));
  const sortedOrders = [...report.orders].sort((a,b) => (b.completedAt?.seconds || 0) - (a.completedAt?.seconds || 0));
  if (role !== "admin") return null;
  const orderTable = orders => <div className="sales-scroll"><table className="sales-table"><thead><tr><th>Order ID</th><th>Member</th><th>Completed</th><th>Items</th><th>Sales</th></tr></thead><tbody>{orders.length ? [...orders].sort((a,b)=>(b.completedAt?.seconds||0)-(a.completedAt?.seconds||0)).map(o => <tr key={o.id}><td>#{o.id.slice(0,8).toUpperCase()}</td><td>{o.memberName || "—"}</td><td>{dateLabel(o.completedAt)}</td><td>{o.totalQuantity ?? "—"}</td><td>{orderCents(o) === null ? "Invalid total" : money(orderCents(o))}</td></tr>) : <tr><td colSpan={5}>No completed orders.</td></tr>}</tbody></table></div>;
  const packageTable = packages => <div className="sales-scroll"><table className="sales-table"><thead><tr><th>Record ID</th><th>Member</th><th>Package</th><th>Registration Type</th><th>Date Availed</th><th>Sales</th></tr></thead><tbody>{packages.length ? [...packages].sort((a,b)=>(b.approvedAt?.seconds||0)-(a.approvedAt?.seconds||0)).map(r => <tr key={r.id}><td>{r.source === "Direct admin registration" ? (r.memberNumber ? `Member #${r.memberNumber}` : r.memberUid) : `#${r.id}`}</td><td>{r.fullName || "—"}</td><td>{r.packageName || "—"}</td><td>{r.source}</td><td>{dateLabel(r.approvedAt)}</td><td>{packageCents(r) === null ? "Invalid price" : money(packageCents(r))}</td></tr>) : <tr><td colSpan={6}>No package sales.</td></tr>}</tbody></table></div>;
  return <div className="sales-page">
    <header><h1 className="page-title">Sales</h1><p>Monitor completed orders, registration packages, individual sales and team sales.</p></header>
    {error ? <div className="sales-error" role="alert">{error}</div> : loading ? <p>Loading sales...</p> : <>
      {report.invalid > 0 && <div className="sales-error" role="alert">{report.invalid} completed order(s) have invalid totals and are excluded from monetary totals. Review these orders.</div>}
      {report.invalidPackages > 0 && <div className="sales-error" role="alert">{report.invalidPackages} registration package(s) have missing or invalid prices and are excluded from monetary totals.</div>}
      <div className="sales-summary" style={{gridTemplateColumns:"repeat(auto-fit, minmax(min(100%, 220px), 1fr))"}}>
        {[
          {key:"members", title:"Total Sales", cents:report.gross, icon:Wallet, hint:"View member sales"},
          {key:"packages", title:"Approved Package Sales", cents:report.packageGross, icon:Gift, hint:"View package records"},
          {key:"orders", title:"Completed Order Sales", cents:report.orderGross, icon:ShoppingBag, hint:"View completed orders"},
        ].map(({key,title,cents,icon:Icon,hint}) => (
          <article key={key} style={{padding:0,display:"block",gridColumn:"auto",outline:activeView===key?"2px solid #b80961":"none",outlineOffset:-2}}>
            <button type="button" aria-pressed={activeView===key} onClick={()=>{setActiveView(key);setExpanded(null);setSearch("");setFilter("all");}} style={{width:"100%",height:"100%",display:"flex",alignItems:"center",gap:12,padding:16,border:0,borderRadius:"inherit",background:activeView===key?"#fff1df":"transparent",color:"inherit",font:"inherit",textAlign:"left",cursor:"pointer",boxSizing:"border-box"}}>
              <Icon size={32} aria-hidden="true" style={{flexShrink:0,color:"#a78020"}}/>
              <div style={{minWidth:0}}><p>{title}</p><strong style={{overflowWrap:"anywhere"}}>{money(cents)}</strong><small style={{display:"block",marginTop:6,color:"#a90959"}}>{activeView===key?"Viewing records":hint}</small></div>
            </button>
          </article>
        ))}
      </div>
      {activeView === "members" && (
      <section className="sales-card">
        <div className="sales-header"><div><h2>{filter === "all" ? "Member Sales" : "Team Sales"}</h2><p>{filter === "all" ? "Completed orders and registration package sales for each member." : "The member's own sales plus direct registered team members' sales."}</p></div><div className="sales-controls"><select aria-label="Sales filter" value={filter} onChange={e=>{setFilter(e.target.value);setExpanded(null);}}><option value="all">All Members ({report.individual.length})</option><option value="teams">Team Leaders ({report.teams.length})</option>{report.invitedTeams.length > 0 && <option value="invitedTeams">Invited Member Teams ({report.invitedTeams.length})</option>}</select><label className="sales-search"><Search size={18}/><input aria-label="Search members or teams" placeholder="Search members or teams..." value={search} onChange={e=>setSearch(e.target.value)}/></label></div></div>
        <div className="sales-scroll"><table className="sales-table"><thead><tr><th>{filter === "all" ? "Member" : filter === "teams" ? "Team Leader" : "Team Member"}</th><th>Rank</th>{isTeamView ? <><th>Team Members</th><th>Personal Sales</th><th>Team Members' Sales</th></> : <th>Team Name</th>}<th>Completed Orders</th><th>Package Sales</th><th>Total Sales</th><th>Details</th></tr></thead><tbody>
          {rows.length ? rows.map(m => <tr key={m.id}><td><strong>{m.name || "Unknown member"}</strong><small>{m.historical ? "Historical / deleted profile" : m.email}</small></td><td>{m.historical ? "—" : rank(m)}</td>{isTeamView ? <><td>{m.children.length}</td><td>{money(m.own.cents)}</td><td>{money(m.teamCents)}</td></> : <td>{m.displayTeamName || "—"}</td>}<td>{m.orders.length}</td><td>{money(m.packageCents)}</td><td className="sales-money">{money(m.cents)}</td><td><button type="button" className="sales-btn" aria-expanded={expanded === m.id} onClick={()=>setExpanded(prev=>prev===m.id?null:m.id)}>{expanded===m.id?<ChevronUp size={16}/>:<ChevronDown size={16}/>} {expanded===m.id?"Hide":"View"}</button></td></tr>) : <tr><td colSpan={isTeamView ? 9 : 7}>No matching members.</td></tr>}
        </tbody></table></div>
        <p className="sales-note">Showing {rows.length} {filter === "all" ? "member records" : "teams"}. Team totals can overlap; the Total Sales card counts each completed order and registration package only once.</p>
        {rows.filter(m=>m.id===expanded).map(m=><div className="sales-details" key={m.id}><h3>{isTeamView ? `Team ${m.name}` : `${m.name || "Unknown member"} — Sales Details`}</h3>{isTeamView && <div className="sales-scroll"><table className="sales-table"><thead><tr><th>Member</th><th>Rank</th><th>Completed Orders</th><th>Personal Sales</th></tr></thead><tbody>{[{...m,...m.own,name:report.directLeaderIds.has(m.id) ? `${m.name} (Leader)` : m.name},...m.children].map(c=><tr key={c.id}><td>{c.name}</td><td>{rank(c)}</td><td>{c.orders.length}</td><td>{money(c.cents)}</td></tr>)}</tbody></table></div>}<h3>Completed Orders</h3>{orderTable(m.orders)}<h3>Approved Package Sales</h3>{packageTable(m.packages)}</div>)}
      </section>
      )}
      {activeView === "packages" && <section className="sales-card"><h2>Approved Member Package Sales</h2><p>Registration packages from direct admin registration and approved invitations. {report.packages.length} package record(s).</p>{packageTable(report.packages)}</section>}
      {activeView === "orders" && <section className="sales-card"><h2>All Completed Orders</h2><p>All-time completed transactions, including historical member accounts.</p>{orderTable(sortedOrders)}</section>}
    </>}
  </div>;
}
