import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Users, ShoppingBag, Wallet, Search, ChevronDown, ChevronUp } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/sales.css";

const money = cents => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const orderCents = order => Number.isSafeInteger(order.totalCents) && order.totalCents >= 0 ? order.totalCents : typeof order.totalPrice === "number" && Number.isSafeInteger(Math.round(order.totalPrice * 100)) && order.totalPrice >= 0 ? Math.round(order.totalPrice * 100) : null;
const dateLabel = stamp => stamp?.toDate?.().toLocaleDateString("en-PH", { timeZone: "Asia/Manila" }) || "—";
const rank = member => member.rank ?? "No Rank";

export default function Sales() {
  const { role, user } = useAuth();
  const [data, setData] = useState({});
  const [errors, setErrors] = useState({});
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);
  useEffect(() => {
    setData({}); setErrors({}); setExpanded(null);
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
    const groups = new Map();
    inviter.forEach((leader, id) => { if (!groups.has(leader)) groups.set(leader, []); groups.get(leader).push(id); });
    const totals = new Map();
    let gross = 0, invalid = 0;
    for (const order of orders) {
      const cents = orderCents(order);
      if (cents === null) invalid++;
      else gross += cents;
      const id = typeof order.memberId === "string" && order.memberId ? order.memberId : "__unknown__";
      if (!totals.has(id)) totals.set(id, { cents: 0, orders: [], invalid: 0 });
      const row = totals.get(id);
      row.orders.push(order); row.cents += cents ?? 0; row.invalid += cents === null ? 1 : 0;
    }
    const personal = id => totals.get(id) || { cents: 0, orders: [], invalid: 0 };
    const individual = members.map(m => ({ ...m, ...personal(m.id), historical: false }));
    totals.forEach((t, id) => { if (!byId.has(id)) individual.push({ id, name: t.orders[0]?.memberName || "Unknown member", email: t.orders[0]?.memberEmail || "", historical: true, ...t }); });
    const teams = members.filter(m => groups.has(m.id)).map(m => {
      const children = groups.get(m.id).map(id => ({ ...byId.get(id), ...personal(id) }));
      const own = personal(m.id);
      const teamCents = children.reduce((sum, c) => sum + c.cents, 0);
      return { ...m, own, children, teamCents, cents: own.cents + teamCents, orders: [...own.orders, ...children.flatMap(c => c.orders)] };
    });
    return { individual, teams, gross, invalid, orders, members };
  }, [data]);
  const error = Object.values(errors).filter(Boolean).join(" ");
  const loading = !data.members || !data.orders || !data.invites;
  const rows = (filter === "all" ? report.individual : report.teams).filter(m => [m.name, m.email, m.teamName, rank(m)].some(v => String(v || "").toLowerCase().includes(search.trim().toLowerCase()))).sort((a,b) => b.cents - a.cents || String(a.name || "").localeCompare(String(b.name || "")));
  const sortedOrders = [...report.orders].sort((a,b) => (b.completedAt?.seconds || 0) - (a.completedAt?.seconds || 0));
  if (role !== "admin") return null;
  const orderTable = orders => <div className="sales-scroll"><table className="sales-table"><thead><tr><th>Order ID</th><th>Member</th><th>Completed</th><th>Items</th><th>Sales</th></tr></thead><tbody>{orders.length ? [...orders].sort((a,b)=>(b.completedAt?.seconds||0)-(a.completedAt?.seconds||0)).map(o => <tr key={o.id}><td>#{o.id.slice(0,8).toUpperCase()}</td><td>{o.memberName || "—"}</td><td>{dateLabel(o.completedAt)}</td><td>{o.totalQuantity ?? "—"}</td><td>{orderCents(o) === null ? "Invalid total" : money(orderCents(o))}</td></tr>) : <tr><td colSpan={5}>No completed orders.</td></tr>}</tbody></table></div>;
  return <div className="sales-page">
    <header><h1 className="page-title">Sales</h1><p>Monitor completed orders, individual sales and team sales.</p></header>
    {error ? <div className="sales-error" role="alert">{error}</div> : loading ? <p>Loading sales...</p> : <>
      {report.invalid > 0 && <div className="sales-error" role="alert">{report.invalid} completed order(s) have invalid totals and are excluded from monetary totals. Review these orders.</div>}
      <div className="sales-summary">
        <article><Wallet/><div><p>Total Sales</p><strong>{money(report.gross)}</strong></div></article>
        <article><ShoppingBag/><div><p>Completed Orders</p><strong>{report.orders.length}</strong></div></article>
        <article><Users/><div><p>Team Leaders</p><strong>{report.teams.length}</strong></div></article>
      </div>
      <section className="sales-card">
        <div className="sales-header"><div><h2>{filter === "all" ? "Member Sales" : "Team Sales"}</h2><p>{filter === "all" ? "Personal completed sales for each member." : "Leader's own sales plus direct registered team members' sales."}</p></div><div className="sales-controls"><select aria-label="Sales filter" value={filter} onChange={e=>{setFilter(e.target.value);setExpanded(null);}}><option value="all">All Members ({report.individual.length})</option><option value="teams">Team Leaders ({report.teams.length})</option></select><label className="sales-search"><Search size={18}/><input aria-label="Search members or teams" placeholder="Search members or teams..." value={search} onChange={e=>setSearch(e.target.value)}/></label></div></div>
        <div className="sales-scroll"><table className="sales-table"><thead><tr><th>{filter === "all" ? "Member" : "Team Leader"}</th><th>Rank</th>{filter === "teams" ? <><th>Team Members</th><th>Personal Sales</th><th>Team Members' Sales</th></> : <th>Team Name</th>}<th>Completed Orders</th><th>Total Sales</th><th>Details</th></tr></thead><tbody>
          {rows.length ? rows.map(m => <tr key={m.id}><td><strong>{m.name || "Unknown member"}</strong><small>{m.historical ? "Historical / deleted profile" : m.email}</small></td><td>{m.historical ? "—" : rank(m)}</td>{filter === "teams" ? <><td>{m.children.length}</td><td>{money(m.own.cents)}</td><td>{money(m.teamCents)}</td></> : <td>{m.teamName || "—"}</td>}<td>{m.orders.length}</td><td className="sales-money">{money(m.cents)}</td><td><button type="button" className="sales-btn" aria-expanded={expanded === m.id} onClick={()=>setExpanded(prev=>prev===m.id?null:m.id)}>{expanded===m.id?<ChevronUp size={16}/>:<ChevronDown size={16}/>} {expanded===m.id?"Hide":"View"}</button></td></tr>) : <tr><td colSpan={filter === "teams" ? 8 : 6}>No matching members.</td></tr>}
        </tbody></table></div>
        <p className="sales-note">Showing {rows.length} {filter === "all" ? "member records" : "teams"}. Team totals can overlap; the Total Sales card counts each order only once.</p>
        {rows.filter(m=>m.id===expanded).map(m=><div className="sales-details" key={m.id}><h3>{filter === "teams" ? `Team ${m.name}` : `${m.name || "Unknown member"} — Completed Orders`}</h3>{filter === "teams" && <div className="sales-scroll"><table className="sales-table"><thead><tr><th>Member</th><th>Rank</th><th>Completed Orders</th><th>Personal Sales</th></tr></thead><tbody>{[{...m,...m.own,name:`${m.name} (Leader)`},...m.children].map(c=><tr key={c.id}><td>{c.name}</td><td>{rank(c)}</td><td>{c.orders.length}</td><td>{money(c.cents)}</td></tr>)}</tbody></table></div>}{orderTable(m.orders)}</div>)}
      </section>
      <section className="sales-card"><h2>All Completed Orders</h2><p>All-time completed transactions, including historical member accounts.</p>{orderTable(sortedOrders)}</section>
    </>}
  </div>;
}
