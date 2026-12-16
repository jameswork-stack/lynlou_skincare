import { useEffect, useState } from "react";
import { collection, doc, query, where, onSnapshot, getDocsFromServer, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";

// Historical records are the stock ledger. Approved outgoing orders reserve stock.
export function calculateStock(uid, profile, incoming, outgoing, products = [], excludeId = null) {
  const rows = new Map();
  const row = (id, name) => {
    if (!rows.has(id)) rows.set(id, {id, name: name || id, registration:0, purchased:0, reserved:0, sold:0});
    return rows.get(id);
  };
  products.forEach(p => row(p.id, p.productName));
  const add = (items, key) => {
    if (!Array.isArray(items)) throw new Error("INVALID_STOCK_RECORD");
    for (const item of items) {
      if (!item || typeof item.productId !== "string" || !item.productId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new Error("INVALID_STOCK_RECORD");
      const r = row(item.productId, item.productName);
      r[key] += item.quantity;
      if (!Number.isSafeInteger(r[key])) throw new Error("INVALID_STOCK_RECORD");
    }
  };
  add(profile.packageRankProducts ?? [], "registration");
  incoming.filter(o => o.memberId === uid && o.status === "completed").forEach(o => add(o.items, "purchased"));
  outgoing.filter(o => o.leaderId === uid && o.id !== excludeId && o.memberId !== uid).forEach(o => {
    if (o.status === "approved") add(o.items, "reserved");
    if (o.status === "completed") add(o.items, "sold");
  });
  return [...rows.values()].map(r => ({...r, onHand:r.registration+r.purchased-r.sold, available:r.registration+r.purchased-r.sold-r.reserved})).sort((a,b)=>a.name.localeCompare(b.name));
}
export function checkStock(rows, items) {
  const needed = new Map();
  if (!Array.isArray(items) || !items.length) throw new Error("INVALID_STOCK_RECORD");
  for (const item of items) {
    if (!item || typeof item.productId !== "string" || !item.productId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new Error("INVALID_STOCK_RECORD");
    const old = needed.get(item.productId);
    const quantity = (old?.quantity || 0) + item.quantity;
    if (!Number.isSafeInteger(quantity)) throw new Error("INVALID_STOCK_RECORD");
    needed.set(item.productId, {quantity, name:item.productName || item.productId});
  }
  const shortages = [...needed].flatMap(([id,item])=>{
    const available = Math.max(0,rows.find(r=>r.id===id)?.available ?? 0);
    return item.quantity > available ? [`${item.name}: need ${item.quantity}, available ${available}`] : [];
  });
  if (shortages.length) throw new Error("INSUFFICIENT_STOCK: " + shortages.join("; ") + ". Please place an order from your dealer.");
}
const records = snapshot => snapshot.docs.map(d=>({...d.data(),id:d.id}));
export function useMemberStock(uid, role) {
  const [state,setState] = useState(null);
  useEffect(()=>{
    if (!uid || role !== "member") return;
    let active = true;
    const update = (key,value,error="") => {if(active) setState(prev=>({...((prev?.uid===uid)?prev:{uid}),[key]:value,[key+"Error"]:error}));};
    const sources = {profile:doc(db,"users",uid), incoming:query(collection(db,"orders"),where("memberId","==",uid)), outgoing:query(collection(db,"orders"),where("leaderId","==",uid)), products:collection(db,"products")};
    const stops = Object.entries(sources).map(([key,source])=>onSnapshot(source,{includeMetadataChanges:true},snap=>{
      if(snap.metadata.fromCache || snap.metadata.hasPendingWrites) {update(key,null);return;}
      update(key,key==="profile"?(snap.exists()?snap.data():null):records(snap));
    },err=>{console.error("Stock listener",key,err);update(key,null,"Unable to load stock. Check connection and permissions.");}));
    return ()=>{active=false;stops.forEach(stop=>stop());};
  },[uid,role]);
  const s = state?.uid===uid && role==="member" ? state : null;
  const error = s?.profileError || s?.incomingError || s?.outgoingError || s?.productsError || "";
  if(error) return {ready:false,error,rows:[]};
  if(!s?.profile || !s.incoming || !s.outgoing || !s.products) return {ready:false,error:"",rows:[]};
  if(s.profile.role!=="member" || s.profile.blocked===true) return {ready:false,error:"Member profile unavailable.",rows:[]};
  try{return {ready:true,error:"",rows:calculateStock(uid,s.profile,s.incoming,s.outgoing,s.products),data:s};}
  catch{return {ready:false,error:"Invalid historical stock records. Contact your administrator.",rows:[]};}
}
export function MemberStockPanel({stock}) {
  return <details style={{background:"white",border:"1px solid #e8d3a2",borderRadius:12,padding:14,margin:"0 0 16px",boxSizing:"border-box",width:"100%"}}>
    <summary style={{cursor:"pointer",fontWeight:700,color:"#805322"}}>Check Onhand Product</summary>
    <p style={{fontSize:12,margin:"10px 0"}}>Registration + completed purchases − completed team sales − reserved approved orders = available stock.</p>
    {!stock.ready ? <p role="status">{stock.error || "Loading current stock..."}</p> : !stock.rows.length ? <p>No products recorded.</p> : <div style={{display:"grid",gap:8}}>{stock.rows.map(r=><div key={r.id} style={{border:"1px solid #e8d3a2",borderRadius:8,padding:10,overflowWrap:"anywhere"}}><div style={{display:"flex",justifyContent:"space-between",gap:8}}><strong>{r.name}</strong><strong style={{color:"#b80961",flexShrink:0}}>{Math.max(0,r.available)} pcs available</strong></div><small>Registration: {r.registration} · Purchased: {r.purchased} · Sold: {r.sold} · Reserved: {r.reserved} · On hand: {r.onHand}</small>{r.available<0 && <p role="status" style={{color:"#b80961"}}>Stock shortfall: {-r.available} pcs. Contact admin or replenish.</p>}</div>)}</div>}
  </details>;
}
// All updated team-order clients serialize transitions through one document per leader.
// Rules must allow this atomic write; aggregate stock is still a client-side check.
export async function updateTeamOrderWithStock(action) {
  const uid = action.uid;
  return runTransaction(db, async tx=>{
    const gate = doc(db,"memberStockLocks",uid);
    const ref = doc(db,"orders",action.id);
    const [gateSnap,snap,profileSnap] = await Promise.all([tx.get(gate),tx.get(ref),tx.get(doc(db,"users",uid))]);
    const order = snap.data();
    const profile = profileSnap.data();
    if (!profileSnap.exists() || profile.role!=="member" || profile.blocked===true || !snap.exists() || order.leaderId!==uid || order.memberId===uid || order.status!==action.current || !({pending:["approved","cancelled"],approved:["completed","cancelled"]}[order.status]||[]).includes(action.next)) throw new Error("ORDER_CHANGED");
    if(action.next!=="cancelled") {
      const [incoming,outgoing] = await Promise.all([getDocsFromServer(query(collection(db,"orders"),where("memberId","==",uid))),getDocsFromServer(query(collection(db,"orders"),where("leaderId","==",uid)))]);
      checkStock(calculateStock(uid,profile,records(incoming),records(outgoing),[],action.id),order.items);
    }
    const revision = gateSnap.exists()?gateSnap.data().revision:0;
    if(!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER) throw new Error("INVALID_STOCK_RECORD");
    const field = {approved:"approvedAt",completed:"completedAt",cancelled:"cancelledAt"}[action.next];
    tx.set(gate,{revision:revision+1,orderId:action.id,updatedAt:serverTimestamp()});
    tx.update(ref,{status:action.next,updatedAt:serverTimestamp(),updatedBy:uid,[field]:serverTimestamp()});
  });
}
