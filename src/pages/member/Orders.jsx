import { createPortal } from "react-dom";
import { useEffect, useState, useRef } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { ShoppingBag, Wallet, Package, PackageCheck, Clock, CheckCircle2, XCircle, Search, MoreVertical, Eye, CalendarDays, UserRound, Phone, X, AlertTriangle } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/orders.css";
import { useMemberStock, updateTeamOrderWithStock, calculateStock, checkStock } from "../../utils/memberStock";

// Approved invitations carry the profile photo the admin approved.
const safeTeamProfilePhoto = value =>
  typeof value === "string" && value.length <= 120000 &&
  /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";

function TeamOrderMemberAvatar({ photo, name }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const initials = (name || "Member").trim().split(/\s+/).filter(Boolean)
    .slice(0, 2).map(part => part.charAt(0).toUpperCase()).join("") || "M";

  return (
    <div className="admin-order-icon" aria-hidden="true"
      style={{ borderRadius: "50%", overflow: "hidden", position: "relative" }}>
      <span style={{ fontSize: "clamp(13px, 3vw, 18px)", fontWeight: 700 }}>
        {initials}
      </span>
      {photo && failedPhoto !== photo && (
        <img key={photo} src={photo} alt="" loading="lazy" decoding="async"
          onError={() => setFailedPhoto(photo)}
          style={{ position: "absolute", inset: 0, display: "block", width: "100%",
            height: "100%", objectFit: "cover", objectPosition: "center" }} />
      )}
    </div>
  );
}

const formatPrice = (price) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(price || 0);

const formatDate = (timestamp) => {
  if (!timestamp?.toDate) return "—";

  return timestamp.toDate().toLocaleString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  });
};

const formatOrderId = id => /^LSE[0-9]+$/.test(id) ? id : id.slice(0, 8).toUpperCase();

const statusLabels = {
  pending: "Pending",
  approved: "Approved",
  completed: "Completed",
  cancelled: "Disapproved",
  rejected: "Rejected",
};

const transitions = {pending:["approved","cancelled"],approved:["completed","cancelled"]};
const actionLabels = {approved:"Approve Order",cancelled:"Disapprove Order",completed:"Complete Order"};

export default function Orders() {
  const {user, role} = useAuth();
  const stock = useMemberStock(user?.uid, role);
  const [stockNotice, setStockNotice] = useState(null);
  const stockDialog = useRef(null);
  useEffect(() => {
    const dialog = stockDialog.current;
    if (stockNotice && dialog && !dialog.open) dialog.showModal();
  }, [stockNotice]);
  const showStockNotice = (message, orderId, insufficient = false) => {
    setStockNotice({ uid: user?.uid, message, orderId, insufficient });
  };
  const [state, setState] = useState({uid:null, orders:[], loading:true, error:""});
  const [teamProfileState, setTeamProfileState] = useState({uid:null, profiles:{}});
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [actionMenu, setActionMenu] = useState(null);
  const [viewInfo, setViewInfo] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [actionError, setActionError] = useState("");
  const [success, setSuccess] = useState("");
  const beginAction = (order, next) => {
    if (lock.current || role !== "member" || order.leaderId !== user?.uid || !(transitions[order.status] || []).includes(next)) return;
    setActionMenu(null); setViewInfo(null); setActionError(""); setSuccess(""); setStockNotice(null);
    if (next !== "cancelled") {
      if (!stock.ready) {showStockNotice(stock.error || "Stock is still loading. Try again.", order.id); return;}
      try { const d = stock.data; checkStock(calculateStock(user.uid,d.profile,d.incoming,d.outgoing,d.products,order.id),order.items); }
      catch (err) {
        const message = String(err?.message || "");
        const insufficient = message.startsWith("INSUFFICIENT_STOCK:");
        showStockNotice(insufficient ? message.replace(/^INSUFFICIENT_STOCK:\s*/, "") : "Invalid stock record. Contact your administrator.", order.id, insufficient);
        return;
      }
    }
    setConfirmAction({id:order.id, current:order.status, next, uid:user.uid, name:order.memberName, price:order.totalPrice});
  };
  const closeConfirm = () => { if (!lock.current) {setConfirmAction(null);setActionError("");} };
  const updateStatus = async () => {
    const action = confirmAction;
    if (!action || lock.current || role !== "member" || !user?.uid || action.uid !== user.uid) return;
    lock.current = true; setBusy(true); setActionError("");
    try {
      await updateTeamOrderWithStock(action);
      setConfirmAction(null);
      setSuccess(`Order #${formatOrderId(action.id)} was ${statusLabels[action.next].toLowerCase()}.` + (action.next === "completed" ? " Rank progress is credited; automatic promotion is checked by the admin Orders page." : ""));
    } catch (err) {
      console.error("Team order update:",err);
      if (String(err?.message || "").startsWith("INSUFFICIENT_STOCK:")) {
        setConfirmAction(null);
        showStockNotice(err.message.replace(/^INSUFFICIENT_STOCK:\s*/, ""), action.id, true);
      } else setActionError(err.message === "INVALID_STOCK_RECORD" ? "Invalid stock record. Contact your administrator." : err.message === "ORDER_CHANGED" ? "This order changed. Close and review the latest status." : err.code === "permission-denied" ? "Permission denied. Check the leader order rules and order assignment." : "Unable to confirm the update. Check the latest status before retrying.");
    } finally {lock.current=false;setBusy(false);}
  };
  useEffect(() => {setConfirmAction(null);setSuccess("");setActionError("");setStockNotice(null);}, [user?.uid,role]);
  useEffect(() => {
    setActionMenu(null); setViewInfo(null);
    setState({uid:user?.uid,orders:[],loading:true,error:""});
    if (!user?.uid || role !== "member") return;
    let active = true;
    const unsubscribe = onSnapshot(query(collection(db,"orders"),where("leaderId","==",user.uid)), snapshot => {
      if (active) setState({uid:user.uid,orders:snapshot.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0)),loading:false,error:""});
    }, err => {
      console.error("Team orders:",err);
      if (active) setState({uid:user.uid,orders:[],loading:false,error:"Unable to load team orders. Check your connection and Firestore permissions."});
    });
    return () => { active = false; unsubscribe(); };
  }, [user?.uid,role]);
  // Read only invitations submitted by this member, using the same
  // authorized query as InviteMember.jsx. Do not read private users docs.
  useEffect(() => {
    const uid = user?.uid;
    setTeamProfileState({uid, profiles:{}});
    if (!uid || role !== "member") return;
    let active = true;
    const unsubscribe = onSnapshot(
      query(collection(db, "memberInvites"), where("inviterId", "==", uid)),
      snapshot => {
        if (!active) return;
        const profiles = Object.create(null);
        snapshot.docs.forEach(invite => {
          const data = invite.data();
          if (data.status !== "approved" || data.inviterId !== uid) return;
          // Current invitations use memberUid; old records may use the UID as ID.
          const memberId = typeof data.memberUid === "string" && data.memberUid
            ? data.memberUid : invite.id;
          profiles[memberId] = {
            name: typeof data.fullName === "string" ? data.fullName.trim() : "",
            photo: safeTeamProfilePhoto(data.profilePhoto),
            phone: typeof data.phoneNumber === "string" ? data.phoneNumber.trim() : "",
          };
        });
        setTeamProfileState({uid, profiles});
      },
      err => {
        if (!active) return;
        console.error("Team member profile photo loading:", err);
        // Never hide orders or disable stock/actions when photos cannot load.
        setTeamProfileState({uid, profiles:{}});
      }
    );
    return () => { active = false; unsubscribe(); };
  }, [user?.uid, role]);

  useEffect(() => {
    if (!actionMenu && !viewInfo) return;
    const close = () => setActionMenu(null);
    const key = e => { if (e.key === "Escape") { close(); setViewInfo(null); } };
    window.addEventListener("click",close);
    window.addEventListener("scroll",close,true);
    window.addEventListener("resize",close);
    window.addEventListener("keydown",key);
    return () => { window.removeEventListener("click",close); window.removeEventListener("scroll",close,true); window.removeEventListener("resize",close); window.removeEventListener("keydown",key); };
  }, [actionMenu,viewInfo]);
  useEffect(() => { setActionMenu(null); }, [search,statusFilter]);
  const toggleMenu = (e, order) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setActionMenu(old => old?.id === order.id ? null : {id:order.id,left:Math.max(8,Math.min(rect.right-210,window.innerWidth-218)),top:Math.max(8,Math.min(rect.bottom+4,window.innerHeight-210))});
  };
  if (role !== "member" || !user?.uid) return null;
  const loading = state.uid !== user.uid || state.loading;
  const error = loading ? "" : state.error;
  // Team Orders must only contain orders assigned to this leader.
  // Direct orders are handled by the admin and must not appear in a leader's team list.
  const orders = loading || error ? [] : state.orders.filter(o =>
    o.leaderId === user.uid &&
    o.isDirectOrder !== true &&
    o.directOrder !== true &&
    String(o.orderType || "").toLowerCase() !== "direct"
  );
  const viewedOrder = orders.find(o => o.id === viewInfo?.id);
  const filteredOrders = orders.filter(o => (statusFilter === "all" || o.status === statusFilter) && [o.id,o.memberName,o.memberEmail,...(Array.isArray(o.items)?o.items.map(i=>i.productName):[])].some(v=>String(v||"").toLowerCase().includes(search.trim().toLowerCase())));
  // Sum all team orders, regardless of search or status filter (same as admin).
  // Prefer stored integer cents and fall back to legacy totalPrice values.
  const totalOrderCents = orders.reduce((sum, order) => {
    const cents = Number.isSafeInteger(order.totalCents) && order.totalCents >= 0
      ? order.totalCents
      : typeof order.totalPrice === "number" && Number.isFinite(order.totalPrice) && order.totalPrice >= 0
        ? Math.round(order.totalPrice * 100)
        : 0;
    return sum + cents;
  }, 0);
  const formattedOrderAmount = formatPrice(totalOrderCents / 100);
  const summaryCards = [
    {title:"No. of Orders",type:"all",icon:ShoppingBag},
    {title:"Pending",type:"pending",icon:Clock},
    {title:"Approved",type:"approved",icon:CheckCircle2},
    {title:"Completed",type:"completed",icon:PackageCheck},
    {title:"Disapproved",type:"cancelled",icon:XCircle},
  ].map(card=>({...card,value:card.type === "all" ? orders.length : orders.filter(o=>o.status===card.type).length}));
  return <div className="admin-orders-page">
    <div className="admin-orders-header"><h1 className="page-title">Team Orders</h1><p>Orders placed by members you directly invited. Approve, disapprove or complete orders assigned to you.</p></div>
      {stockNotice?.uid === user.uid && createPortal(
        <dialog ref={stockDialog} className="team-stock-warning-dialog" aria-labelledby="team-stock-warning-title" aria-describedby="team-stock-warning-message" onClose={() => setStockNotice(null)} onCancel={() => setStockNotice(null)}>
          <div className="team-stock-warning-body">
            <button type="button" className="team-stock-warning-close" aria-label="Close warning" onClick={() => setStockNotice(null)}><X size={22}/></button>
            <div className="team-stock-warning-icon"><AlertTriangle size={32} aria-hidden="true"/></div>
            <h2 id="team-stock-warning-title">{stockNotice.insufficient ? "Insufficient Stock" : "Unable to Check Stock"}</h2>
            <p className="team-stock-warning-order">Order #{formatOrderId(stockNotice.orderId)}</p>
            <div id="team-stock-warning-message" className="team-stock-warning-message">
              {stockNotice.insufficient ? <>
                <p>Your available product quantity is not enough to process this order.</p>
                <ul>{stockNotice.message.replace(/\.?\s*Please place an order from your dealer\.?$/i, "").split("; ").filter(Boolean).map((line, index) => <li key={index}>{line}</li>)}</ul>
                <strong>Please place an order from your dealer.</strong>
              </> : <p>{stockNotice.message}</p>}
            </div>
            <button type="button" className="team-stock-warning-ok" autoFocus onClick={() => setStockNotice(null)}>OK</button>
          </div>
        </dialog>, document.body
      )}
      {success && <div className="admin-orders-success" role="status"><CheckCircle2 size={21}/><span>{success}</span><button type="button" aria-label="Dismiss message" onClick={()=>setSuccess("")}><X size={18}/></button></div>}
      {/* SUMMARY CARDS */}

      <div className="admin-orders-summary">

        <div
          className="admin-orders-summary-card admin-orders-total-amount"
          style={{ cursor: "default", textAlign: "left", minWidth: 0 }}
          title="Total amount of all team orders, including disapproved orders"
        >
          <div className="admin-orders-summary-icon all">
            <Wallet size={25} />
          </div>
          <div className="admin-orders-summary-info" style={{ minWidth: 0 }}>
            <p>Total Order Amount</p>
            <h2
              className="admin-orders-total-amount-value"
              style={{ "--amount-chars": Math.max(1, formattedOrderAmount.length) }}
            >
              {loading || error ? "—" : formattedOrderAmount}
            </h2>
          </div>
        </div>

        {summaryCards.map((card) => {
          const Icon = card.icon;

          return (
            <button
              type="button"
              className={`admin-orders-summary-card ${
                statusFilter === card.type
                  ? "selected"
                  : ""
              }`}
              key={card.title}
              onClick={() =>
                setStatusFilter(card.type)
              }
              aria-pressed={statusFilter === card.type}
            >

              <div
                className={`admin-orders-summary-icon ${card.type}`}
              >
                <Icon size={25} />
              </div>

              <div className="admin-orders-summary-info">
                <p>{card.title}</p>

                <h2>
                  {loading || error ? "—" : card.value}
                </h2>
              </div>

            </button>
          );
        })}

      </div>

      <div className="admin-orders-list-header"><div><h2>Team Order List</h2><p>View orders assigned to you.</p></div><div className="admin-orders-filters"><div className="admin-orders-search"><Search size={18}/><input aria-label="Search orders" placeholder="Search member, product or order..." value={search} onChange={e=>setSearch(e.target.value)}/></div><select className="admin-orders-filter-select" aria-label="Filter orders by status" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">All Status</option>{Object.entries(statusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div></div>
      <div className="admin-orders-list">
        {loading ? <div className="admin-orders-empty"><ShoppingBag size={40}/><p>Loading team orders...</p></div> : error ? <div className="admin-orders-empty" role="alert">{error}</div> : !filteredOrders.length ? <div className="admin-orders-empty"><ShoppingBag size={45}/><h3>{orders.length ? "No matching orders" : "No team orders yet"}</h3><p>Orders assigned to you will appear here.</p></div> : (
          filteredOrders.map((order) => {
            const memberProfile = teamProfileState.uid === user.uid
              ? teamProfileState.profiles[order.memberId] : null;
            const memberName =
              (typeof order.memberName === "string" ? order.memberName.trim() : "") ||
              memberProfile?.name || "Unknown member";

            return (
              <div
                className="admin-order-card"
                key={order.id}
              >

                {/* ORDER HEADER */}

                <div className="admin-order-card-header" style={{ flexWrap: "wrap" }}>

                  <div className="admin-order-title" style={{ flex: "1 1 200px", minWidth: 0 }}>

                    <TeamOrderMemberAvatar photo={memberProfile?.photo || ""} name={memberName} />

                    <div style={{ flex: "1 1 0", minWidth: 0 }}>
                      <h3 style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 9, rowGap: 3 }}>
                        <span style={{ maxWidth: "100%", overflowWrap: "anywhere" }}>
                          Order #{formatOrderId(order.id)}
                        </span>
                        <span style={{ minWidth: 0, maxWidth: "100%", overflowWrap: "anywhere", fontSize: "0.95em", color: "var(--text-primary)" }}>
                          {memberName}
                        </span>
                      </h3>

                      <div className="admin-order-date" style={{ marginBottom: 5, minWidth: 0 }}>
                        <Phone size={14} style={{ flexShrink: 0 }} />
                        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                          {memberProfile?.phone || "Phone not provided"}
                        </span>
                      </div>

                      <div className="admin-order-date">
                        <CalendarDays size={14} />

                        {formatDate(order.createdAt)}
                      </div>
                    </div>

                  </div>

                  <div style={{display:"flex",alignItems:"center",gap:8,flexShrink:0,marginLeft:"auto",maxWidth:"100%"}}>
                  <span
                    className={`admin-order-status ${order.status}`}
                  >
                    {statusLabels[order.status] ||
                      "Unknown"}
                  </span>

                    <button type="button" aria-label={`Actions for order ${order.id}`} aria-expanded={actionMenu?.id === order.id}
                      onClick={e => toggleMenu(e, order)}
                      style={{display:"inline-flex",alignItems:"center",justifyContent:"center",background:"transparent",border:0,padding:8,cursor:"pointer",color:"inherit"}}>
                      <MoreVertical size={22}/>
                    </button>
                  </div>

                </div>

                {/* ORDER TOTAL */}

                <div className="admin-order-total-section">

                  <div className="admin-order-total-items">
                    <Package size={18} />

                    <span>
                      {order.totalQuantity || 0} items
                    </span>
                  </div>

                  <div className="admin-order-total-price">

                    <span>Total Price</span>

                    <strong>
                      {formatPrice(order.totalPrice)}
                    </strong>

                  </div>

                </div>


              </div>
            );
          })
        )}

      </div>

      {actionMenu && (() => {
        const order = filteredOrders.find(o=>o.id===actionMenu.id);
        if (!order) return null;
        const style = {display:"flex",alignItems:"center",gap:8,width:"100%",textAlign:"left",border:0,background:"transparent",padding:10,cursor:"pointer",color:"#4a2c3a",font:"inherit"};
        const view = type => {setActionMenu(null);setViewInfo({id:order.id,type});};
        return createPortal(<div onClick={e=>e.stopPropagation()} style={{position:"fixed",left:actionMenu.left,top:actionMenu.top,width:"min(210px, calc(100vw - 16px))",boxSizing:"border-box",maxHeight:`calc(100vh - ${actionMenu.top + 8}px)`,overflowY:"auto",zIndex:10000,background:"white",border:"1px solid #f1d9e4",borderRadius:8,padding:4,boxShadow:"0 8px 24px #0002"}}><button type="button" style={style} onClick={()=>view("member")}><UserRound size={17}/> Member Information</button><button type="button" style={style} onClick={()=>view("details")}><Eye size={17}/> View Order Details</button>{(transitions[order.status] || []).map(next => <button key={next} type="button" disabled={busy} style={{...style,color:next === "cancelled" ? "#b91c1c" : "#397749"}} onClick={()=>beginAction(order,next)}>{next === "cancelled" ? <XCircle size={17}/> : next === "completed" ? <PackageCheck size={17}/> : <CheckCircle2 size={17}/>} {actionLabels[next]}</button>)}</div>,document.body);
      })()}
      {role === "member" && viewInfo && createPortal(
        <div className="admin-order-modal-overlay" onClick={() => setViewInfo(null)}>
          <div className="admin-order-modal" role="dialog" aria-modal="true" aria-labelledby="order-view-title" onClick={e => e.stopPropagation()}
            style={{width:"min(720px, 94vw)",maxWidth:"720px",maxHeight:"90vh",overflowY:"auto",boxSizing:"border-box"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12}}>
              <h2 id="order-view-title">{viewInfo.type === "member" ? "Member Information" : "Order Details"}</h2>
              <button type="button" autoFocus aria-label="Close details" onClick={() => setViewInfo(null)} style={{background:"transparent",border:0,cursor:"pointer",color:"inherit"}}><X size={22}/></button>
            </div>
            {viewedOrder ? <>
              <p>Order #{formatOrderId(viewedOrder.id)} · {statusLabels[viewedOrder.status] || "Unknown"}</p>
              {viewInfo.type === "member" ? (
                <div className="admin-order-member">

                  <div className="admin-order-member-icon">
                    <UserRound size={22} />
                  </div>

                  <div className="admin-order-member-info">
                    <span>Member Information</span>

                    <h4>
                      {viewedOrder.memberName ||
                        "Unknown Member"}
                    </h4>

                    <p>{viewedOrder.memberEmail}</p>

                  </div>

                </div>


              ) : (
                  <div className="admin-order-card-body">

                    <div className="admin-order-table-wrapper">

                      <table className="admin-order-table">

                        <thead>
                          <tr>
                            <th>Product Name</th>
                            <th>Price</th>
                            <th>Quantity</th>
                            <th>Subtotal</th>
                          </tr>
                        </thead>

                        <tbody>

                          {(Array.isArray(viewedOrder.items) ? viewedOrder.items : []).map(
                            (item, index) => (
                              <tr
                                key={`${item.productId}-${index}`}
                              >

                                <td>
                                  <div className="admin-order-product">

                                    <div className="admin-order-product-icon">
                                      <Package size={18} />
                                    </div>

                                    <span>
                                      {item.productName}
                                    </span>

                                  </div>
                                </td>

                                <td>
                                  {formatPrice(item.price)}
                                </td>

                                <td>
                                  {item.quantity}
                                </td>

                                <td>
                                  <strong>
                                    {formatPrice(item.subtotal)}
                                  </strong>
                                </td>

                              </tr>
                            )
                          )}

                        </tbody>

                      </table>

                    </div>

                    {/* STATUS UPDATE DATES */}

                    <div className="admin-order-status-dates">

                      {viewedOrder.approvedAt && (
                        <p>
                          <strong>Approved:</strong>{" "}
                          {formatDate(viewedOrder.approvedAt)}
                        </p>
                      )}

                      {viewedOrder.completedAt && (
                        <p>
                          <strong>Completed:</strong>{" "}
                          {formatDate(viewedOrder.completedAt)}
                        </p>
                      )}

                      {viewedOrder.cancelledAt && (
                        <p>
                          <strong>Disapproved:</strong>{" "}
                          {formatDate(viewedOrder.cancelledAt)}
                        </p>
                      )}

                    </div>

                  </div>

              )}
              {viewInfo.type === "details" && <p><strong>Total: {formatPrice(viewedOrder.totalPrice)}</strong> · {viewedOrder.totalQuantity || 0} items</p>}
            </> : <p>This order is no longer available.</p>}
            <div className="admin-order-modal-buttons"><button type="button" className="admin-order-back-btn" onClick={() => setViewInfo(null)}>Close</button></div>
          </div>
        </div>, document.body
      )}

      {confirmAction && confirmAction.uid === user.uid && createPortal(
        <div className="admin-order-modal-overlay" onClick={closeConfirm}>
          <div className="admin-order-modal" role="dialog" aria-modal="true" aria-labelledby="leader-confirm-title" onClick={e=>e.stopPropagation()}>
            <h2 id="leader-confirm-title">{actionLabels[confirmAction.next]}</h2>
            <p>Are you sure you want to {actionLabels[confirmAction.next].toLowerCase()} #{formatOrderId(confirmAction.id)}?</p>
            <div className="admin-order-modal-summary"><div><span>Member</span><strong>{confirmAction.name || "—"}</strong></div><div><span>Total Price</span><strong>{formatPrice(confirmAction.price)}</strong></div><div><span>New Status</span><strong>{statusLabels[confirmAction.next]}</strong></div></div>
            {actionError && <div className="admin-order-action-error" role="alert">{actionError}</div>}
            <div className="admin-order-modal-buttons"><button type="button" className="admin-order-back-btn" disabled={busy} onClick={closeConfirm}>Go Back</button><button type="button" className={`admin-order-confirm-btn ${confirmAction.next}`} disabled={busy} onClick={updateStatus}>{busy ? "Updating..." : "Confirm"}</button></div>
          </div>
        </div>,document.body
      )}
      {!loading && !error && <div className="admin-orders-list-footer">Showing {filteredOrders.length} of {orders.length} orders</div>}
    </div>;
}
