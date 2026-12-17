import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Users, Network, Gift, ShoppingBag } from 'lucide-react';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import '../../styles/report.css';

const options = [
  {id:'uplines', label:'All Upline List', icon:Network},
  {id:'members', label:'All Members', icon:Users},
  {id:'packages', label:'Total Availed Packages', icon:Gift},
  {id:'orders', label:'Total All Orders', icon:ShoppingBag},
];
const formatter = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'});
function day(value) {
  const d = value instanceof Date ? value : value?.toDate?.();
  if (!(d instanceof Date) || !Number.isFinite(d.getTime())) return '';
  const p = Object.fromEntries(formatter.formatToParts(d).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const peso = new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'});
const money = value => typeof value==='number' && Number.isFinite(value) && value>=0 ? peso.format(value) : '—';
const orderAmount = order => money(Number.isSafeInteger(order.totalCents)&&order.totalCents>=0 ? order.totalCents/100 : order.totalPrice);
const orderStatus = status => ({pending:'Pending',approved:'Approved',completed:'Completed',cancelled:'Disapproved',rejected:'Rejected'}[status]||status||'Unknown');
function RecordList({type,rows}) {
  const packages=type==='packages';
  return <div style={{marginTop:16}}>
    <h2>{packages?'Availed Package Records':'All Order Records'}</h2>
    <p>{rows.length} matching record(s)</p>
    <div className="lr-table-wrap"><table>
      <thead>{packages?<tr><th>No.</th><th>Member Name</th><th>Package</th><th>Package Price</th><th>Registered Through</th><th>Upline</th><th>Date Availed</th></tr>:<tr><th>No.</th><th>Order ID</th><th>Member Name</th><th>Products</th><th>Total Quantity</th><th>Total Price</th><th>Status</th><th>Date Ordered</th></tr>}</thead>
      <tbody>{rows.length?rows.map((r,i)=>packages?<tr key={r.id}>
        <td>{i+1}</td><td>{r.fullName||'—'}{r.email&&<small style={{display:'block',marginTop:4}}>{r.email}</small>}</td><td>{r.packageName||r.packageId||'—'}</td><td>{money(r.packagePrice)}</td><td>{r.source}</td><td>{r.inviterName}</td><td>{r.date}</td>
      </tr>:<tr key={r.id}>
        <td>{i+1}</td><td>{r.id}</td><td>{r.memberName||'—'}</td><td>{Array.isArray(r.items)&&r.items.length?r.items.map((item,index)=><div key={index} style={{marginBottom:4}}>{item?.productName||item?.productId||'Unknown product'} × {item?.quantity??'—'}</div>):'—'}</td><td>{r.totalQuantity??'—'}</td><td>{orderAmount(r)}</td><td>{orderStatus(r.status)}</td><td>{r.date}</td>
      </tr>):<tr><td colSpan={packages?7:8}>No matching records.</td></tr>}</tbody>
    </table></div>
  </div>;
}
export default function Report() {
  const {user,role} = useAuth();
  const uid = user?.uid;
  const [type,setType] = useState('uplines');
  const [from,setFrom] = useState(()=>day(new Date()).slice(0,7)+'-01');
  const [to,setTo] = useState(()=>day(new Date()));
  const [state,setState] = useState(null);
  useEffect(()=>{
    setState(null);
    if(role!=='admin'||!uid) return;
    let active=true;
    const sources={};
    if(type==='uplines'||type==='members'||type==='packages') sources.members=query(collection(db,'users'),where('role','==','member'));
    if(type==='uplines'||type==='packages') sources.invites=query(collection(db,'memberInvites'),where('status','==','approved'));
    if(type==='orders') sources.orders=collection(db,'orders');
    const stops=Object.entries(sources).map(([key,source])=>onSnapshot(source,snap=>{
      if(active) setState(prev=>({...((prev?.uid===uid&&prev?.type===type)?prev:{uid,type}),[key]:snap.docs.map(d=>({...d.data(),id:d.id})),[key+'Error']:''}));
    },err=>{
      console.error('Report '+key,err);
      if(active) setState(prev=>({...((prev?.uid===uid&&prev?.type===type)?prev:{uid,type}),[key]:null,[key+'Error']:'Unable to load report. Check Firestore permissions and connection.'}));
    }));
    return ()=>{active=false;stops.forEach(stop=>stop());};
  },[uid,role,type]);
  const data=state?.uid===uid&&state?.type===type?state:null;
  const required=type==='uplines'?['members','invites']:type==='members'?['members']:type==='packages'?['invites','members']:['orders'];
  const error=required.map(k=>data?.[k+'Error']).filter(Boolean).join(' ');
  const loading=required.some(k=>!Array.isArray(data?.[k]));
  const invalidRange=Boolean(from&&to&&from>to);
  const report=useMemo(()=>{
    let missing=0;
    const inside=d=>!!d&&(!from||d>=from)&&(!to||d<=to);
    const members=data?.members||[], invites=data?.invites||[];
    let rows=[], count=0;
    if(type==='members') {
      rows=members.map(m=>({...m,date:day(m.createdAt)})).filter(m=>{if(!m.date)missing++;return inside(m.date);});
    } else if(type==='uplines') {
      const ids=new Set(members.map(m=>m.id));
      const first=new Map(), children=new Map(), unknown=new Set();
      // Determine first approval across ALL history before applying date filters.
      for(const r of invites) {
        const child=r.memberUid||r.id, leader=r.inviterId;
        if(r.status!=='approved'||!ids.has(leader)||!ids.has(child)||child===leader)continue;
        if(!children.has(leader))children.set(leader,new Set());
        children.get(leader).add(child);
      }
      // Historical approvals (including deleted invitees) establish leadership date.
      for(const r of invites) {
        if(r.status!=='approved'||!children.has(r.inviterId)||(r.memberUid||r.id)===r.inviterId)continue;
        const d=day(r.approvedAt);
        if(!d){unknown.add(r.inviterId);continue;}
        if(!first.has(r.inviterId)||d<first.get(r.inviterId))first.set(r.inviterId,d);
      }
      rows=members.filter(m=>children.has(m.id)).map(m=>({...m,date:unknown.has(m.id)?'':first.get(m.id)||'',teamCount:children.get(m.id).size})).filter(m=>{if(!m.date)missing++;return inside(m.date);});
    } else {
      const invitationPackages=invites.filter(r=>r.status==='approved'&&typeof r.packageId==='string'&&r.packageId.trim());
      const invitationMemberIds=new Set(invitationPackages.map(r=>r.memberUid).filter(id=>typeof id==='string'&&id));
      const memberById=new Map(members.map(m=>[m.id,m]));
      const directPackages=members.filter(m=>typeof m.packageId==='string'&&m.packageId.trim()&&!m.inviteRequestId&&!invitationMemberIds.has(m.id))
        .map(m=>({id:`direct-package-${m.id}`,packageId:m.packageId,packageName:m.packageName,packagePrice:m.packagePrice,fullName:m.name,email:m.email,approvedAt:m.createdAt,source:'Direct registration',inviterName:'Admin'}));
      const records=type==='packages'?[...invitationPackages.map(r=>({...r,id:`invite-${r.id}`,source:'Approved invitation',inviterName:memberById.get(r.inviterId)?.name||r.teamName||'—'})),...directPackages]:data?.orders||[];
      rows=records.map(r=>({...r,date:day(type==='packages'?r.approvedAt:r.createdAt)})).filter(r=>{if(!r.date)missing++;return inside(r.date);});
      count=rows.length;
    }
    rows.sort((a,b)=>b.date.localeCompare(a.date)||String(a.name||a.fullName||a.memberName||'').localeCompare(String(b.name||b.fullName||b.memberName||''))||a.id.localeCompare(b.id));
    return {rows,count,missing};
  },[data,type,from,to]);
  if(role!=='admin'||!uid)return null;
  const selected=options.find(o=>o.id===type), Icon=selected.icon;
  return <main className="lr-page">
    <header><h1>Report</h1><p>View membership, package and order reports.</p></header>
    <section className="lr-card">
      <h2>Report Type</h2>
      <div className="lr-options">{options.map(({id,label,icon:Symbol})=><button key={id} type="button" aria-pressed={type===id} onClick={()=>setType(id)} className={type===id?'lr-selected':''}><Symbol size={23}/>{label}</button>)}</div>
      <div className="lr-dates"><label>From Date<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To Date<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label><button type="button" onClick={()=>{setFrom('');setTo('');}}>All Time</button></div>
      <p className="lr-note">Inclusive dates · Philippine time · Blank dates have no limit.</p>
    </section>
    <section className="lr-card" aria-live="polite">
      <h2>{selected.label}</h2>
      {invalidRange?<p role="alert">From Date must not be later than To Date.</p>:error?<p role="alert">{error}</p>:loading?<p>Loading report...</p>:<>
        {report.missing>0&&<p className="lr-note">{report.missing} record(s) excluded because the relevant date is missing or uncertain.</p>}
        {type==='uplines'||type==='members'?<><p>{report.rows.length} record(s)</p><div className="lr-table-wrap"><table><thead><tr><th>No.</th><th>Full Name</th><th>Email</th><th>Phone Number</th><th>Rank</th>{type==='uplines'&&<th>Direct Members</th>}<th>{type==='uplines'?'Date Became Leader':'Date Registered'}</th></tr></thead><tbody>{report.rows.length?report.rows.map((m,i)=><tr key={m.id}><td>{i+1}</td><td>{m.name||'—'}</td><td>{m.email||'—'}</td><td>{m.phoneNumber||'—'}</td><td>{m.rank||'No Rank'}</td>{type==='uplines'&&<td>{m.teamCount}</td>}<td>{m.date}</td></tr>):<tr><td colSpan={type==='uplines'?7:6}>No matching records.</td></tr>}</tbody></table></div></>:<><div className="lr-count"><Icon size={36}/><p>{selected.label}</p><strong>{report.count.toLocaleString('en-PH')}</strong></div><RecordList type={type} rows={report.rows}/></>}
      </>}
    </section>
  </main>;
}
