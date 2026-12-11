import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Wallet, Users, ShoppingBag, Medal, Trophy, TrendingUp } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/adminDashboard.css";

const RANKS = ["No Rank", "Reseller", "Dealer Tier 2", "Dealer Tier 1", "Distributor"];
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

export default function AdminDashboard() {
  const { role, user, profile } = useAuth();
  const [data, setData] = useState({});
  const [errors, setErrors] = useState({});
  const [today, setToday] = useState(() => dayKey(new Date()));
  const [limit, setLimit] = useState("5");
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
    return { total, invalid, undated, recentOrders, days, recentTotal: days.reduce((sum,d) => sum+d.cents,0), counts, unknownRanks, leaderboard, memberCount: members.length, orderCount: orders.length };
  }, [data, today]);
  const error = Object.values(errors).filter(Boolean).join(" ");
  const loading = !data.members || !data.orders;
  const max = Math.max(1, ...report.days.map(d => d.cents));
  const chartMax = Math.max(100, Math.ceil(max / 400) * 400);
  const leaders = limit === "all" ? report.leaderboard : report.leaderboard.slice(0, Number(limit));
  if (role !== "admin") return null;
  return <div className="ad-dashboard">
    <header className="ad-hero">
      <div className="ad-brand"><span>LYNLOU</span><small>SKIN ESSENTIALS</small><i aria-hidden="true" /></div>
      <div className="ad-welcome"><div className="ad-avatar" aria-hidden="true">{(profile?.name || "Admin").trim().charAt(0).toUpperCase() || "A"}</div><div><p>Welcome back,</p><h1>{profile?.name || "Administrator"}</h1><span className="ad-admin-badge"><Medal size={17}/> Administrator</span><small>Admin Dashboard</small></div></div>
    </header>
    {error ? <div className="ad-warning" role="alert">{error}</div> : loading ? <p role="status">Loading dashboard...</p> : <>
      {!!(report.invalid || report.undated || report.unknownRanks) && <div className="ad-warning" role="status">{report.invalid > 0 && <p>{report.invalid} completed order(s) have invalid sales amounts and are excluded from monetary totals.</p>}{report.undated > 0 && <p>{report.undated} completed order(s) have no valid completion date; excluded from the 30-day chart.</p>}{report.unknownRanks > 0 && <p>{report.unknownRanks} member(s) have an unrecognized rank.</p>}</div>}
      <div className="ad-summary">
        <article><Wallet/><div><p>Total Accumulated Sales</p><strong>{money(report.total)}</strong><small>All-time completed orders</small></div></article>
        <article><Users/><div><p>Total Downlines</p><strong>{report.memberCount}</strong><small>All registered members</small></div></article>
        <article><ShoppingBag/><div><p>Completed Orders</p><strong>{report.orderCount}</strong><small>All-time transactions</small></div></article>
      </div>
      <section className="ad-card"><h2 className="ad-ribbon"><Medal size={21}/> My Organization (Downlines)</h2><p>Total members by rank</p><div className="ad-ranks">{RANKS.map((rank,i)=><article key={rank} className={`ad-rank ad-rank-${i}`}><Medal size={24}/><span>{rank}</span><strong>{report.counts[rank]}</strong><small>{report.memberCount ? (report.counts[rank]/report.memberCount*100).toFixed(1) : "0.0"}% of downlines</small><div className="ad-rank-track"><div style={{width:`${report.memberCount?report.counts[rank]/report.memberCount*100:0}%`}}/></div></article>)}</div></section>
      <section className="ad-card">
        <div className="ad-section-header"><div><h2><TrendingUp size={21}/> Sales Overview</h2><p>Last 30 days · {shortDay(report.days[0].key)} – {shortDay(today)} · Philippine time</p></div><div className="ad-period-total"><small>30-day sales · {report.recentOrders} orders</small><strong>{money(report.recentTotal)}</strong></div></div>
        <div className="ad-chart-scroll"><div className="ad-chart" role="group" aria-label="Daily completed sales for the last 30 days">
          <div className="ad-axis">{[1,.75,.5,.25,0].map(t => <span key={t}>{money(chartMax*t)}</span>)}</div>
          <div className="ad-plot"><div className="ad-gridlines" aria-hidden="true">{[0,1,2,3,4].map(i=><div key={i}/>)}</div><div className="ad-bars">{report.days.map((d,i)=><div className="ad-day" key={d.key}><div className="ad-bar-track"><div className="ad-bar" tabIndex={0} aria-label={`${shortDay(d.key)}: ${money(d.cents)}`} style={{height:`${d.cents/chartMax*100}%`,minHeight:d.cents>0?2:0}}><span className="ad-tooltip">{shortDay(d.key)}: {money(d.cents)}</span></div></div><span className="ad-day-label">{i%5===0||i===29?shortDay(d.key):""}</span></div>)}</div></div>
        </div></div>
        <details className="ad-daily-details"><summary>View daily sales values</summary><div className="ad-daily-values">{report.days.map(d=><div key={d.key}><span>{shortDay(d.key)}</span><strong>{money(d.cents)}</strong></div>)}</div></details>
      </section>
      <section className="ad-card"><div className="ad-section-header"><div><h2><Trophy size={21}/> Top Highest Downlines Sales</h2><p>Ranked by all-time personal completed sales.</p></div><select aria-label="Leaderboard limit" value={limit} onChange={e=>setLimit(e.target.value)}><option value="5">Top 5</option><option value="10">Top 10</option><option value="all">All selling members</option></select></div><div className="ad-leader-list">{leaders.length ? leaders.map((m,i)=><article className="ad-leader-row" key={m.id}><span className="ad-leader-avatar" aria-hidden="true">{(m.name || "M").charAt(0).toUpperCase()}</span><div className="ad-leader-info"><strong>{i+1}. {m.name || "Unnamed member"}</strong><span className="ad-rank-badge">{m.rank}</span><small>{m.blocked ? "Blocked" : "Active"} · {m.orders} completed orders{m.teamName ? ` · Team ${m.teamName}` : ""}</small></div><div className="ad-leader-sales"><strong>{money(m.cents)}</strong><small>Personal sales</small></div></article>) : <p>No members with completed sales yet.</p>}</div><p className="ad-note">Showing {leaders.length} of {report.leaderboard.length} members with positive completed sales.</p></section>
    </>}
  </div>;
}
