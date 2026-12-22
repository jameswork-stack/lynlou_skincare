import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocsFromServer, onSnapshot, query, where } from 'firebase/firestore';
import { Users, Network, Gift, ShoppingBag, Download } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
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
const orderValue = order => Number.isSafeInteger(order.totalCents)&&order.totalCents>=0 ? order.totalCents/100 : order.totalPrice;
const orderAmount = order => money(orderValue(order));
const orderStatus = status => ({pending:'Pending',approved:'Approved',completed:'Completed',cancelled:'Disapproved',rejected:'Rejected'}[status]||status||'Unknown');

function reportSources(type) {
  const sources={};
  if(type==='uplines'||type==='members'||type==='packages') sources.members=query(collection(db,'users'),where('role','==','member'));
  if(type==='uplines'||type==='packages') sources.invites=query(collection(db,'memberInvites'),where('status','==','approved'));
  if(type==='orders') sources.orders=collection(db,'orders');
  return sources;
}
const snapshotRows = snap => snap.docs.map(d=>({...d.data(),id:d.id}));

// Shared by the on-screen report and PDF, so filters and counts stay consistent.
function buildReport(data,type,from,to) {
  let missing=0;
  const inside=d=>!!d&&(!from||d>=from)&&(!to||d<=to);
  const members=data?.members||[], invites=data?.invites||[];
  let rows=[];
  if(type==='members') {
    rows=members.map(m=>({...m,date:day(m.createdAt)})).filter(m=>{if(!m.date)missing++;return inside(m.date);});
  } else if(type==='uplines') {
    const ids=new Set(members.map(m=>m.id));
    const children=new Map();
    // Count direct registered members before applying date filters.
    for(const r of invites) {
      const child=r.memberUid||r.id, leader=r.inviterId;
      if(r.status!=='approved'||!ids.has(leader)||!ids.has(child)||child===leader)continue;
      if(!children.has(leader))children.set(leader,new Set());
      children.get(leader).add(child);
    }
    // Direct registrations from Admin > Manage Member > Add Member are
    // uplines from their registration date, even before they invite anyone.
    // Exclude invited profiles, including older approved invitation records.
    const approvedInviteMemberIds=new Set(invites
      .filter(r=>r.status==='approved')
      .map(r=>r.memberUid||r.id));
    const isDirectRegistration=m=>!m.inviterId&&!m.inviteRequestId&&!approvedInviteMemberIds.has(m.id);
    rows=members
      .filter(isDirectRegistration)
      .map(m=>({
        ...m,
        date:day(m.createdAt),
        teamCount:children.get(m.id)?.size||0,
      }))
      .filter(m=>{if(!m.date)missing++;return inside(m.date);});
  } else {
    const invitationPackages=invites.filter(r=>r.status==='approved'&&typeof r.packageId==='string'&&r.packageId.trim());
    const invitationMemberIds=new Set(invitationPackages.map(r=>r.memberUid).filter(id=>typeof id==='string'&&id));
    const memberById=new Map(members.map(m=>[m.id,m]));
    const directPackages=members.filter(m=>typeof m.packageId==='string'&&m.packageId.trim()&&!m.inviteRequestId&&!invitationMemberIds.has(m.id))
      .map(m=>({id:`direct-package-${m.id}`,packageId:m.packageId,packageName:m.packageName,packagePrice:m.packagePrice,fullName:m.name,email:m.email,approvedAt:m.createdAt,source:'Direct registration',inviterName:'Admin'}));
    const records=type==='packages'?[...invitationPackages.map(r=>({...r,id:`invite-${r.id}`,source:'Approved invitation',inviterName:memberById.get(r.inviterId)?.name||r.teamName||'—'})),...directPackages]:data?.orders||[];
    rows=records.map(r=>({...r,date:day(type==='packages'?r.approvedAt:r.createdAt)})).filter(r=>{if(!r.date)missing++;return inside(r.date);});
  }
  rows.sort((a,b)=>b.date.localeCompare(a.date)||String(a.name||a.fullName||a.memberName||'').localeCompare(String(b.name||b.fullName||b.memberName||''))||a.id.localeCompare(b.id));
  // Sum the same date-filtered orders shown on screen and exported to PDF.
  // All order statuses are included; this is order value, not completed sales.
  let totalOrderCents=0, invalidOrderAmounts=0;
  if(type==='orders') {
    for(const order of rows) {
      const value=orderValue(order);
      const cents=typeof value==='number'&&Number.isFinite(value)&&value>=0
        ? Math.round(value*100) : null;
      if(!Number.isSafeInteger(cents)) {
        invalidOrderAmounts++;
        continue;
      }
      totalOrderCents+=cents;
    }
  }
  const totalOrderAmount=Number.isSafeInteger(totalOrderCents)?totalOrderCents/100:null;
  return {rows,count:rows.length,missing,totalOrderAmount,invalidOrderAmounts};
}

// Use PHP instead of the peso symbol for compatibility with the built-in PDF font.
const pdfMoney = value => typeof value==='number'&&Number.isFinite(value)&&value>=0
  ? 'PHP '+value.toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})
  : '-';
const cell = value => String(value===null||value===undefined||value===''?'-':value).replace(/—/g,'-');

function pdfTable(type,rows) {
  if(type==='uplines'||type==='members') {
    const leader=type==='uplines';
    return {
      head:[['No.','Full Name','Email','Phone Number','Rank',...(leader?['Direct Members']:[]),leader?'Date Became Leader':'Date Registered']],
      body:rows.map((m,i)=>[i+1,cell(m.name),cell(m.email),cell(m.phoneNumber),cell(m.rank||'No Rank'),...(leader?[cell(m.teamCount)]:[]),cell(m.date)]),
    };
  }
  if(type==='packages') {
    return {
      head:[['No.','Member Name / Email','Package','Package Price','Registered Through','Upline','Date Availed']],
      body:rows.map((r,i)=>[i+1,[cell(r.fullName),r.email].filter(Boolean).join('\n'),cell(r.packageName||r.packageId),pdfMoney(r.packagePrice),cell(r.source),cell(r.inviterName),cell(r.date)]),
    };
  }
  return {
    head:[['No.','Order ID','Member Name','Products','Total Quantity','Total Price','Status','Date Ordered']],
    body:rows.map((r,i)=>[i+1,cell(r.id),cell(r.memberName),
      Array.isArray(r.items)&&r.items.length?r.items.map(item=>cell(item?.productName||item?.productId||'Unknown product')+' x '+cell(item?.quantity)).join('\n'):'-',
      cell(r.totalQuantity),pdfMoney(orderValue(r)),cell(orderStatus(r.status)),cell(r.date)]),
  };
}

function downloadReportPdf(type,report,from,to) {
  const label=options.find(o=>o.id===type).label;
  const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4'});
  const width=doc.internal.pageSize.getWidth(), height=doc.internal.pageSize.getHeight();
  const margin=12;
  const range=from||to?`From: ${from||'No limit'}   |   To: ${to||'No limit'}`:'All Time';
  const generated=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date());
  doc.setProperties({title:`Lynlou Skin Essentials - ${label}`,subject:'Admin report',author:'Lynlou Skin Essentials'});
  doc.setTextColor(128,32,68);
  doc.setFont('helvetica','bold');
  doc.setFontSize(18);
  doc.text('Lynlou Skin Essentials',margin,17);
  doc.setFontSize(15);
  doc.text(label,margin,25);
  doc.setTextColor(60,60,60);
  doc.setFont('helvetica','normal');
  doc.setFontSize(10);
  doc.text(range,margin,33);
  doc.text(`Generated: ${generated} (Philippine time)`,margin,39);
  doc.setFont('helvetica','bold');
  doc.text(`Total Records: ${report.rows.length.toLocaleString('en-PH')}`,margin,45);
  let startY=50;
  if(type==='orders') {
    doc.text(`Total Order Amount: ${pdfMoney(report.totalOrderAmount)}`,margin,startY+1);
    startY+=6;
    doc.setFont('helvetica','normal');
    doc.text('Includes all order statuses; not completed sales only.',margin,startY+1);
    startY+=6;
    if(report.invalidOrderAmounts>0) {
      doc.setTextColor(128,32,68);
      doc.text(`${report.invalidOrderAmounts} order(s) excluded from the amount: invalid or missing price.`,margin,startY+1);
      startY+=6;
    }
  }
  if(report.missing>0) {
    doc.setFont('helvetica','normal');
    doc.setTextColor(128,32,68);
    doc.text(`${report.missing} record(s) excluded: missing or uncertain date.`,margin,startY+1);
    startY+=6;
  }
  const {head,body}=pdfTable(type,report.rows);
  autoTable(doc,{
    head,
    body:body.length?body:[[{content:'No matching records.',colSpan:head[0].length,styles:{halign:'center'}}]],
    startY,
    margin:{top:15,right:margin,bottom:16,left:margin},
    theme:'grid',
    showHead:'everyPage',
    rowPageBreak:'avoid',
    styles:{font:'helvetica',fontSize:8,cellPadding:2.6,overflow:'linebreak',valign:'top',lineColor:[226,205,156],lineWidth:0.15,textColor:[45,45,45]},
    headStyles:{fillColor:[128,32,68],textColor:[255,255,255],fontStyle:'bold'},
    alternateRowStyles:{fillColor:[255,248,251]},
    ...(type==='orders'?{columnStyles:{0:{cellWidth:10},1:{cellWidth:43},2:{cellWidth:38},3:{cellWidth:76},4:{cellWidth:21},5:{cellWidth:31},6:{cellWidth:23},7:{cellWidth:31}}}:{}),
  });
  const totalPages=doc.getNumberOfPages();
  for(let page=1;page<=totalPages;page++) {
    doc.setPage(page);
    doc.setFont('helvetica','normal');
    doc.setFontSize(8);
    doc.setTextColor(110,80,95);
    doc.text('Lynlou Skin Essentials | Confidential admin report',margin,height-7);
    doc.text(`Page ${page} of ${totalPages}`,width-margin,height-7,{align:'right'});
  }
  doc.save(`Lynlou-${type}-${from||'start'}-to-${to||'end'}.pdf`);
}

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
  const [exporting,setExporting] = useState(null);
  const [exportError,setExportError] = useState('');
  const exportLock=useRef(null);

  useEffect(()=>{
    setExporting(null);
    setExportError('');
    return ()=>{exportLock.current=null;};
  },[uid,role]);

  useEffect(()=>{
    setState(null);
    if(role!=='admin'||!uid) return;
    let active=true;
    const sources=reportSources(type);
    const stops=Object.entries(sources).map(([key,source])=>onSnapshot(source,snap=>{
      if(active) setState(prev=>({...((prev?.uid===uid&&prev?.type===type)?prev:{uid,type}),[key]:snapshotRows(snap),[key+'Error']:''}));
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
  const report=useMemo(()=>buildReport(data,type,from,to),[data,type,from,to]);

  // Export the selected report using the current date range.
  const handleExport=async(exportType)=>{
    if(role!=='admin'||!uid||invalidRange||exportLock.current) return;
    const token=Symbol('export');
    exportLock.current=token;
    setExportError('');
    setExporting(exportType);
    const exportFrom=from, exportTo=to;
    try {
      // Fetch fresh server records, rather than exporting an incomplete loading state.
      const entries=await Promise.all(Object.entries(reportSources(exportType)).map(async([key,source])=>[key,snapshotRows(await getDocsFromServer(source))]));
      if(exportLock.current!==token)return;
      const result=buildReport(Object.fromEntries(entries),exportType,exportFrom,exportTo);
      downloadReportPdf(exportType,result,exportFrom,exportTo);
    } catch(err) {
      if(exportLock.current!==token)return;
      console.error('Report PDF export:',err);
      setExportError('Unable to export PDF. Please check your connection and Firestore permissions, then try again.');
    } finally {
      if(exportLock.current===token) {
        exportLock.current=null;
        setExporting(null);
      }
    }
  };

  if(role!=='admin'||!uid)return null;
  const selected=options.find(o=>o.id===type), Icon=selected.icon;
  return <main className="lr-page">
    <header><h1>Report</h1><p>View membership, package and order reports.</p></header>
    <section className="lr-card">
      <h2>Report Type</h2>
      <div className="lr-options">
        {options.map(({id,label,icon:ReportIcon})=>(
          <button key={id} type="button" aria-pressed={type===id}
            disabled={!!exporting} onClick={()=>setType(id)}
            className={type===id?'lr-selected':''}>
            <ReportIcon size={23}/>{label}
          </button>
        ))}
      </div>
      <div className="lr-dates"><label>From Date<input type="date" value={from} onChange={e=>setFrom(e.target.value)} disabled={!!exporting}/></label><label>To Date<input type="date" value={to} onChange={e=>setTo(e.target.value)} disabled={!!exporting}/></label><button type="button" disabled={!!exporting} onClick={()=>{setFrom('');setTo('');}}>All Time</button></div>
      <p className="lr-note">Inclusive dates · Philippine time · Blank dates have no limit.</p>
    </section>
    <section className="lr-card" aria-live="polite">
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap',marginBottom:12}}>
        <h2 style={{margin:0,minWidth:0,flex:'1 1 140px'}}>{selected.label}</h2>
        <button type="button" disabled={!!exporting||invalidRange}
          onClick={()=>handleExport(type)}
          aria-label={`Export ${selected.label} as PDF`}
          style={{display:'inline-flex',alignItems:'center',justifyContent:'center',gap:7,flexShrink:0,marginLeft:'auto',minHeight:38,padding:'9px 14px',border:'1px solid #c49a43',borderRadius:10,background:'#b80961',color:'#fff',fontSize:12,fontWeight:700,whiteSpace:'nowrap',cursor:exporting||invalidRange?'not-allowed':'pointer',opacity:exporting||invalidRange?0.6:1}}>
          <Download size={16} aria-hidden="true"/>{exporting?'Exporting...':'Export PDF'}
        </button>
      </div>
      {exportError&&<p role="alert" style={{color:'#a52e53',marginTop:12}}>{exportError}</p>}
      {invalidRange?<p role="alert">From Date must not be later than To Date.</p>:error?<p role="alert">{error}</p>:loading?<p>Loading report...</p>:<>
        {report.missing>0&&<p className="lr-note">{report.missing} record(s) excluded because the relevant date is missing or uncertain.</p>}
        {type==='uplines'||type==='members'?<><p>{report.rows.length} record(s)</p><div className="lr-table-wrap"><table><thead><tr><th>No.</th><th>Full Name</th><th>Email</th><th>Phone Number</th><th>Rank</th>{type==='uplines'&&<th>Direct Members</th>}<th>{type==='uplines'?'Date Became Leader':'Date Registered'}</th></tr></thead><tbody>{report.rows.length?report.rows.map((m,i)=><tr key={m.id}><td>{i+1}</td><td>{m.name||'—'}</td><td>{m.email||'—'}</td><td>{m.phoneNumber||'—'}</td><td>{m.rank||'No Rank'}</td>{type==='uplines'&&<td>{m.teamCount}</td>}<td>{m.date}</td></tr>):<tr><td colSpan={type==='uplines'?7:6}>No matching records.</td></tr>}</tbody></table></div></>:<><div className="lr-count"><Icon size={36}/><p>{selected.label}</p><strong>{report.count.toLocaleString('en-PH')}</strong></div>{type==='orders'&&<div style={{marginTop:12,padding:16,border:'1px solid #e2cd9c',borderRadius:10,background:'#fff8fb',textAlign:'center'}}>
          <p style={{margin:'0 0 6px',fontWeight:600}}>Total Order Amount</p>
          <strong style={{fontSize:'clamp(22px,4vw,30px)',color:'#802044',overflowWrap:'anywhere'}}>{money(report.totalOrderAmount)}</strong>
          <p className="lr-note" style={{margin:'8px 0 0'}}>Includes all order statuses; not completed sales only.</p>
          {report.invalidOrderAmounts>0&&<p className="lr-note" role="status" style={{color:'#a52e53'}}>{report.invalidOrderAmounts} order(s) excluded from the amount due to an invalid or missing price.</p>}
        </div>}<RecordList type={type} rows={report.rows}/></>}
      </>}
    </section>
  </main>;
}
