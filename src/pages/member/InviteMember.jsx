import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, query, where, addDoc, getDocFromServer, doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { UserPlus, X, CheckCircle2, MoreVertical, Pencil, Trash2, ChevronDown, ChevronUp, Eye } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/manageMember.css";

const safeInvitePhoto = value => typeof value === "string" && value.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";
function InvitePhoto({ value, name }) {
  const photo = safeInvitePhoto(value);
  return <div style={{position:"relative",width:112,height:112,borderRadius:"50%",overflow:"hidden",border:"2px solid #c49a43",background:"#fff5df",display:"grid",placeItems:"center",fontSize:36,color:"#805322",margin:"0 auto"}}>
    {(name?.trim() || "Member").charAt(0).toUpperCase()}
    {photo && <img key={photo} src={photo} alt="Invited member profile" onError={e=>{e.currentTarget.style.display="none";}} style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"cover"}}/>}
  </div>;
}

async function compressProfilePhoto(file) {
  if (!/^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.type) || file.size > 20 * 1024 * 1024) throw new Error("Choose a supported image up to 20 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (!ctx || !image.naturalWidth || !image.naturalHeight) throw new Error("Cannot decode this photo.");
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 256, 256);
    ctx.drawImage(image, (image.naturalWidth-side)/2, (image.naturalHeight-side)/2, side, side, 0, 0, 256, 256);
    for (const quality of [0.85, 0.7, 0.5, 0.3]) {
      const result = canvas.toDataURL("image/jpeg", quality);
      if (result.startsWith("data:image/jpeg;base64,") && result.length <= 120000) return result;
    }
    throw new Error("Photo is too large after compression. Try another photo.");
  } finally { URL.revokeObjectURL(url); }
}

const initialForm = { fullName: "", email: "", phoneNumber: "", packageId: "", profilePhoto: "" };

const money = value => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
const validPackage = p => typeof p.packageName === "string" && p.packageName.length > 0 && typeof p.price === "number" && Number.isFinite(p.price) && p.price >= 0;

export default function InviteMember() {
  const { user, role, profile } = useAuth();
  const [form, setForm] = useState(initialForm);
  const [showForm, setShowForm] = useState(false);
  const [showRequests, setShowRequests] = useState(false);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoLock = useRef(false);
  const photoInput = useRef(null);
  const photoSession = useRef(0);
  useEffect(() => { photoSession.current++; setPhotoBusy(false); photoLock.current = false; return () => { photoSession.current++; }; }, [user?.uid, role]);
  const attachPhoto = async e => {
    const file = e.target.files?.[0]; e.target.value = "";
    e.target.value = "";
    if (!file || busy.current || photoLock.current) return;
    const session = photoSession.current;
    photoLock.current = true; setPhotoBusy(true); setError("");
    try {
      const profilePhoto = await compressProfilePhoto(file);
      if (session === photoSession.current) setForm(prev => ({...prev, profilePhoto}));
    } catch (err) { if (session === photoSession.current) setError(err.message || "Unable to compress photo."); }
    finally { if (session === photoSession.current) { photoLock.current = false; setPhotoBusy(false); } }
  };
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  const [packages, setPackages] = useState([]);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [packagesError, setPackagesError] = useState("");
  useEffect(() => {
    setPackages([]); setPackagesError("");
    if (!user?.uid || role !== "member") { setPackagesLoading(false); return; }
    setPackagesLoading(true);
    return onSnapshot(collection(db, "packages"), snapshot => {
      setPackages(snapshot.docs.map(d => ({ ...d.data(), id: d.id })).filter(validPackage).sort((a,b) => a.packageName.localeCompare(b.packageName)));
      setPackagesLoading(false); setPackagesError("");
    }, err => {
      console.error("Package loading error:", err);
      setPackages([]); setPackagesLoading(false); setPackagesError("Unable to load packages. Check Firestore permissions.");
    });
  }, [user?.uid, role]);
  const [products, setProducts] = useState({});
  const [productStatus, setProductStatus] = useState("loading");
  useEffect(() => {
    setProducts({});
    setProductStatus("loading");
    if (!showForm || !user?.uid || role !== "member") return;
    return onSnapshot(collection(db, "products"), snapshot => {
      setProducts(Object.fromEntries(snapshot.docs.map(d => [d.id, d.data().productName])));
      setProductStatus("ready");
    }, err => {
      console.error("Package product loading error:", err);
      setProducts({}); setProductStatus("error");
    });
  }, [showForm, user?.uid, role]);
  const selectedPackage = packages.find(p => p.id === form.packageId);
  const pendingRequests = requests.filter(r => r.status !== "approved");
  const teamMembers = requests.filter(r => r.status === "approved");
  const [viewTeam, setViewTeam] = useState(null);
  const teamDialog = useRef(null);
  const viewedMember = role === "member" && viewTeam?.uid === user?.uid
    ? teamMembers.find(r => r.id === viewTeam.id && r.inviterId === user.uid) : null;
  useEffect(() => { setViewTeam(null); }, [user?.uid, role]);
  useEffect(() => {
    const dialog = teamDialog.current;
    if (viewedMember && dialog && !dialog.open) dialog.showModal();
  }, [viewedMember]);
  const canChange = r => r.status === "pending" && r.requestType === "adminCreatesAccount" && r.inviterId === user?.uid;

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = e => { if (e.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key);
    };
  }, [menu]);

  const toggleMenu = (e, request) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu(old => old?.id === request.id ? null : {
      id: request.id,
      left: Math.max(8, Math.min(rect.right - 150, window.innerWidth - 158)),
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 110))
    });
  };
  const openEdit = request => {
    if (!canChange(request) || busy.current) return;
    setMenu(null); setEditing(request);
    setForm({ fullName: request.fullName, email: request.email, phoneNumber: request.phoneNumber, packageId: request.packageId || "", profilePhoto: safeInvitePhoto(request.profilePhoto) });
    setError(""); setSuccess(""); setShowForm(true);
  };
  const checkPending = async (transaction, ref) => {
    const snap = await transaction.get(ref);
    if (!snap.exists() || !canChange(snap.data())) throw new Error("REQUEST_CHANGED");
    return snap.data();
  };
  const removeRequest = async request => {
    setMenu(null);
    if (!canChange(request) || busy.current || !window.confirm(`Delete the invitation for ${request.fullName}?`)) return;
    busy.current = true; setSaving(true); setError(""); setSuccess("");
    try {
      await runTransaction(db, async transaction => {
        const ref = doc(db, "memberInvites", request.id);
        await checkPending(transaction, ref);
        transaction.delete(ref);
      });
      setSuccess("Invitation deleted.");
    } catch (err) {
      console.error("Invite deletion error:", err.code || err.message);
      setError("Unable to delete. The request may already be approved or changed. Check the latest list and permissions.");
    } finally { busy.current = false; setSaving(false); }
  };

  useEffect(() => {
    setRequests([]);
    setListError("");
    if (!user?.uid || role !== "member") { setLoading(false); return; }
    setLoading(true);
    return onSnapshot(query(collection(db, "memberInvites"), where("inviterId", "==", user.uid)), snapshot => {
      setRequests(snapshot.docs.map(d => ({ ...d.data(), id: d.id }))
        .sort((a,b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
      setLoading(false);
      setListError("");
    }, err => {
      console.error("Invite list error:", err);
      setRequests([]);
      setLoading(false);
      setListError("Unable to load requests. Check your Firestore rules.");
    });
  }, [user?.uid, role]);

  const reset = () => { photoSession.current++; photoLock.current = false; setPhotoBusy(false); setForm(initialForm); setEditing(null); setError(""); };
  const closeForm = () => { if (!busy.current) { setShowForm(false); reset(); } };
  const change = e => { setForm(prev => ({ ...prev, [e.target.name]: e.target.value })); setError(""); };
  const handleSubmit = async e => {
    e.preventDefault();
    if (busy.current || photoLock.current || role !== "member" || !user?.uid) return;
    setError(""); setSuccess("");
    const fullName = form.fullName.trim();
    const email = form.email.trim().toLowerCase();
    const phoneNumber = form.phoneNumber.trim();
    const profilePhoto = safeInvitePhoto(form.profilePhoto);
    if (!profilePhoto) {
      setError("Please attach a profile picture of the invited member.");
      return;
    }
    if (!fullName || fullName.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^(09[0-9]{9}|\+639[0-9]{9})$/.test(phoneNumber)) {
      setError("Enter a valid name, email and Philippine mobile number."); return;
    }
    if (requests.some(r => r.id !== editing?.id && r.email?.toLowerCase() === email)) { setError("An invitation for this email already exists. Check your request list."); return; }
    if (packagesLoading || packagesError || !selectedPackage) { setError("Please select an available package."); return; }
    busy.current = true; setSaving(true);
    try {
      const packageSnap = await getDocFromServer(doc(db, "packages", selectedPackage.id));
      const latest = packageSnap.data();
      if (!packageSnap.exists() || !validPackage(latest) || latest.packageName !== selectedPackage.packageName || latest.price !== selectedPackage.price || JSON.stringify(latest.products ?? []) !== JSON.stringify(selectedPackage.products ?? [])) throw new Error("PACKAGE_CHANGED");
      const packageFields = { packageId: packageSnap.id, packageName: latest.packageName, packagePrice: latest.price };
      if (editing) {
        await runTransaction(db, async transaction => {
          const ref = doc(db, "memberInvites", editing.id);
          const current = await checkPending(transaction, ref);
          if (["fullName", "email", "phoneNumber", "packageId", "packageName", "packagePrice", "profilePhoto"].some(key => current[key] !== editing[key])) throw new Error("REQUEST_CHANGED");
          transaction.update(ref, { fullName, email, phoneNumber, ...packageFields, profilePhoto });
        });
        reset(); setShowForm(false); setSuccess("Invitation updated.");
        return;
      }
      const inviter = await getDocFromServer(doc(db, "users", user.uid));
      const teamName = inviter.data()?.name;
      if (!inviter.exists() || inviter.data().role !== "member" || typeof teamName !== "string" || !teamName.trim()) throw new Error("INVALID_TEAM");
      await addDoc(collection(db, "memberInvites"), {
        fullName, email, phoneNumber, inviterId: user.uid, teamName, ...packageFields, profilePhoto,
        requestType: "adminCreatesAccount", status: "pending", createdAt: serverTimestamp()
      });
      reset(); setShowForm(false); setSuccess("Invitation submitted. Awaiting admin approval.");
    } catch (err) {
      console.error("Invite submission error:", err);
      setError(err.message === "PACKAGE_CHANGED" ? "The package changed or is unavailable. Review the current package selection and try again." : err.message === "REQUEST_CHANGED" ? "The request has changed or been approved. Close the form and check the latest list." : err.code === "permission-denied" ? "Permission denied. Ask the admin to publish the new invitation rules." : "Unable to submit the invitation. Check your request list before retrying.");
    } finally { busy.current = false; setSaving(false); }
  };

  return (
    <div className="manage-member-page">
      {/* BUSINESS CIRCLE BANNER */}
      <div style={{ marginBottom: 24, border: "1px solid var(--border, #f1d9e4)", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
        <img src={`${import.meta.env.BASE_URL}lynlou-business-circle.jpg`}
          alt="Lynlou Business Circle — two ways to earn, grow your network and unlock rewards"
          style={{ display: "block", width: "100%", height: "auto" }} />
      </div>
      <div className="member-page-header"><div><h1 className="page-title">Invite Member</h1><p className="member-page-description">Invite a new Lynlou Skin Essentials member and track approval.</p></div>
        <button type="button" className="add-member-btn" disabled={saving} onClick={() => { reset(); setSuccess(""); setShowForm(true); }}><UserPlus size={19}/> Add Invite Member</button>
      </div>
      {success && <div className="member-success" role="status"><CheckCircle2 size={20}/><span>{success}</span><button type="button" aria-label="Dismiss" onClick={() => setSuccess("")}><X size={18}/></button></div>}
      {!showForm && error && <div className="member-form-error" role="alert">{error}</div>}
      <div className="member-list-card">
        <div className="member-list-header" style={{ flexWrap: "wrap", gap: 12 }}>
          <div><h2>My Request List</h2><p>{requests.filter(r => r.status === "pending").length} pending · {teamMembers.length} approved</p></div>
          <button type="button" className="add-member-btn" aria-expanded={showRequests} aria-controls="invite-request-table"
            onClick={() => { setMenu(null); setShowRequests(previous => !previous); }}>
            {showRequests ? <ChevronUp size={18}/> : <ChevronDown size={18}/>}
            {showRequests ? "Hide Request List" : "Show Request List"}
          </button>
        </div>
        <div id="invite-request-table" hidden={!showRequests} style={{ display: showRequests ? undefined : "none" }}>
        {showRequests && <div className="member-table-wrapper"><table className="member-table" style={{ minWidth: 720 }}>
          <thead><tr><th>Full Name</th><th>Email</th><th>Phone Number</th><th>Package</th><th>Date</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{loading || listError || !pendingRequests.length ? <tr><td colSpan={7} className="member-empty">{loading ? "Loading requests..." : listError || "No invite requests yet."}</td></tr> : pendingRequests.map(r => <tr key={r.id}>
            <td>{r.fullName}</td><td>{r.email}</td><td>{r.phoneNumber}</td><td>{r.packageName ? `${r.packageName} — ${money(r.packagePrice)}` : "—"}</td><td>{r.createdAt?.toDate?.().toLocaleDateString("en-PH") || "—"}</td>
            <td><span className={`member-role-badge ${r.status === "pending" ? "pending" : ""}`}>{r.status === "disapproved" ? "Disapproved" : r.status === "approved" ? "Approved" : r.status === "draft" ? "Not submitted" : "Pending"}</span></td>
            <td>{canChange(r) ? <button type="button" aria-label={`Actions for ${r.fullName}`} aria-expanded={menu?.id === r.id} disabled={saving} onClick={e => toggleMenu(e, r)} style={{ background: "transparent", border: "none", cursor: "pointer", color: "inherit", padding: 8 }}><MoreVertical size={20}/></button> : r.status === "disapproved" ? "—" : "Contact admin (old request)"}</td>
          </tr>)}</tbody>
        </table></div>}
        </div>
      </div>
      <div className="member-list-card" style={{ marginTop: 24 }}>
        <div className="member-list-header"><div><h2>{profile?.name ? `Team ${profile.name}` : "My Team"}</h2><p>{teamMembers.length} approved members · Approved package amounts are credited to your personal sales.</p></div></div>
        <div className="member-table-wrapper invite-team-wrapper"><table className="member-table invite-team-table">
          <thead><tr><th scope="col" className="invite-team-number">No.</th><th scope="col" className="invite-team-name">Full Name</th><th scope="col" className="invite-team-desktop-detail">Email</th><th scope="col" className="invite-team-desktop-detail">Phone Number</th><th scope="col" className="invite-team-desktop-detail">Package</th><th scope="col" className="invite-team-desktop-detail">Date Approved</th><th scope="col" className="invite-team-status">Status</th><th scope="col" className="invite-team-action">Action</th></tr></thead>
          <tbody>{loading || listError || !teamMembers.length ? <tr><td colSpan={6} className="member-empty invite-team-empty-desktop">{loading ? "Loading team..." : listError || "No approved team members yet."}</td><td colSpan={4} className="member-empty invite-team-empty-mobile">{loading ? "Loading team..." : listError || "No approved team members yet."}</td></tr> : teamMembers.map((r, index) => <tr key={r.id}>
            <td className="invite-team-number">{index + 1}</td><td className="invite-team-name">{r.fullName}</td><td className="invite-team-desktop-detail">{r.email}</td><td className="invite-team-desktop-detail">{r.phoneNumber}</td><td className="invite-team-desktop-detail">{r.packageName ? `${r.packageName} — ${money(r.packagePrice)}` : "—"}</td><td className="invite-team-desktop-detail">{r.approvedAt?.toDate?.().toLocaleDateString("en-PH") || "—"}</td><td className="invite-team-status"><span className="member-role-badge">Approved</span></td>
            <td className="invite-team-action"><button type="button" className="invite-team-view" aria-label={`View details for ${r.fullName}`} onClick={() => {setMenu(null); setViewTeam({uid:user.uid,id:r.id});}}><Eye size={17}/><span>View Details</span></button></td>
          </tr>)}</tbody>
        </table></div>
      </div>
      {viewedMember && createPortal(
        <dialog ref={teamDialog} className="invite-team-dialog" aria-labelledby="invite-team-title" onClose={() => setViewTeam(null)} onCancel={() => setViewTeam(null)} onClick={e => {if(e.target === e.currentTarget) setViewTeam(null);}}>
          <section className="invite-team-detail-body">
            <div className="invite-team-detail-head"><h2 id="invite-team-title">Member Details</h2><button type="button" className="invite-team-close" aria-label="Close details" onClick={() => setViewTeam(null)}><X size={22}/></button></div>
            <InvitePhoto value={viewedMember.profilePhoto} name={viewedMember.fullName}/>
            <dl className="invite-team-detail-list">
              {[["Full Name",viewedMember.fullName],["Email",viewedMember.email],["Phone Number",viewedMember.phoneNumber],["Package",viewedMember.packageName],["Package Price",typeof viewedMember.packagePrice === "number" && Number.isFinite(viewedMember.packagePrice) ? money(viewedMember.packagePrice) : "—"],["Date Approved",viewedMember.approvedAt?.toDate?.().toLocaleDateString("en-PH",{timeZone:"Asia/Manila"})],["Status","Approved"]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}
            </dl>
            <p className="invite-team-detail-note">Information recorded on the approved invitation.</p>
            <div className="invite-team-detail-footer"><button type="button" className="invite-team-view" onClick={() => setViewTeam(null)}>Close</button></div>
          </section>
        </dialog>, document.body
      )}
      {showRequests && menu && (() => {
        const request = pendingRequests.find(r => r.id === menu.id);
        if (!request || !canChange(request)) return null;
        return createPortal(<div onClick={e => e.stopPropagation()} style={{ position: "fixed", top: menu.top, left: menu.left, width: 150, zIndex: 10000, background: "#fff", border: "1px solid #f1d9e4", borderRadius: 8, padding: 4, boxShadow: "0 8px 24px #0002" }}>
          <button type="button" disabled={saving} onClick={() => openEdit(request)} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", border: 0, background: "transparent", padding: 10, cursor: "pointer", color: "#4a2c3a" }}><Pencil size={16}/> Edit</button>
          <button type="button" disabled={saving} onClick={() => removeRequest(request)} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", border: 0, background: "transparent", padding: 10, cursor: "pointer", color: "#b85c7a" }}><Trash2 size={16}/> Delete</button>
        </div>, document.body);
      })()}
      {showForm && <div className="member-modal-overlay" onClick={closeForm}><div className="member-modal" style={{ maxHeight: "90vh", overflowY: "auto" }} role="dialog" aria-modal="true" aria-labelledby="invite-title" onClick={e => e.stopPropagation()}>
        <div className="member-modal-header"><div className="member-modal-title"><div className="member-modal-icon"><UserPlus size={23}/></div><div><h2 id="invite-title">{editing ? "Edit Invite Member" : "Add Invite Member"}</h2><p>{editing ? "Update your pending request." : "Submit a new member for approval."}</p></div></div><button type="button" className="member-close-btn" disabled={saving} aria-label="Close" onClick={closeForm}><X size={23}/></button></div>
        <form onSubmit={handleSubmit}>
          {error && <div className="member-form-error" role="alert">{error}</div>}
          {[{name:"email",label:"Email Address",type:"email",maxLength:254},{name:"fullName",label:"Full Name",type:"text",maxLength:150},{name:"phoneNumber",label:"Phone Number",type:"tel",maxLength:13}].map(field => <div className="member-form-group" key={field.name}><label htmlFor={`invite-${field.name}`}>{field.label} <span>*</span></label><input id={`invite-${field.name}`} name={field.name} type={field.type} maxLength={field.maxLength} value={form[field.name]} onChange={change} disabled={saving} required autoComplete="off" placeholder={field.name === "phoneNumber" ? "09XXXXXXXXX" : `Enter ${field.label.toLowerCase()}`}/></div>)}
          <div className="member-form-group" style={{textAlign:"center",padding:14,border:"1px solid #e8d3a2",borderRadius:12}}>
            <label>Profile Picture <span>*</span></label>
            <InvitePhoto value={form.profilePhoto} name={form.fullName}/>
            <input type="file" accept="image/*" ref={photoInput} onChange={attachPhoto} hidden style={{display:"none"}} disabled={saving || photoBusy}/>
            <div style={{display:"flex",justifyContent:"center",gap:8,flexWrap:"wrap",marginTop:12}}>
              <button type="button" className="add-member-btn" disabled={saving || photoBusy} onClick={()=>photoInput.current?.click()}>{photoBusy ? "Compressing..." : form.profilePhoto ? "Change Picture" : "Attach Profile Picture"}</button>
              {form.profilePhoto && <button type="button" className="member-cancel-btn" disabled={saving || photoBusy} onClick={()=>setForm(prev=>({...prev,profilePhoto:""}))}>Remove</button>}
            </div>
            <small style={{display:"block",marginTop:8}}>A profile picture is required. It is compressed automatically and saved with your request. Attach only with the new member's permission.</small>
          </div>
          <fieldset className="invite-package-picker">
            <legend>Select Package *</legend>
            <div className="member-form-group" style={{ marginBottom: 12 }}>
              <select
                id="invite-package"
                name="packageId"
                aria-label="Select Package"
                value={selectedPackage ? form.packageId : ""}
                onChange={change}
                disabled={saving || packagesLoading || !!packagesError || !packages.length}
                required
                style={{ width: "100%", boxSizing: "border-box", padding: "13px 12px", border: "1px solid #c49a43", borderRadius: 9, background: "#ffffff", color: "#432a22", font: "inherit", fontSize: 16 }}
              >
                <option value="" disabled>
                  {packagesLoading ? "Loading packages..." : packagesError ? "Packages unavailable" : !packages.length ? "No packages available" : "Choose a package"}
                </option>
                {packages.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.packageName} — {money(p.price)}
                  </option>
                ))}
              </select>
              {packagesError && <p role="alert">{packagesError}</p>}
            </div>
            {!packagesLoading && form.packageId && !selectedPackage && <p role="alert">Previously selected package unavailable. Choose another package.</p>}
            {selectedPackage && <section className="invite-package-info" aria-live="polite">
              <h3>{selectedPackage.packageName}</h3>
              {selectedPackage.details && <p>{selectedPackage.details}</p>}
              <strong className="invite-package-price">{money(selectedPackage.price)}</strong>
              <h4>Included Products</h4>
              {productStatus === "loading" && <p>Loading product names...</p>}
              {productStatus === "error" && <p role="alert">Product names could not be loaded. Check your connection and permissions.</p>}
              {Array.isArray(selectedPackage.products) && selectedPackage.products.length ? <table><thead><tr><th>Product</th><th>Quantity</th></tr></thead><tbody>
                {selectedPackage.products.map((item, index) => <tr key={`${item?.productId}-${index}`}><td>{products[item?.productId] || item?.productName || (productStatus === "loading" ? "Loading..." : `Unavailable product (${item?.productId || "unknown"})`)}</td><td>{Number.isSafeInteger(item?.quantity) && item.quantity > 0 ? `${item.quantity} pcs` : "—"}</td></tr>)}
              </tbody></table> : <p>No included products recorded.</p>}
            </section>}
          </fieldset>
           <div className="member-role-info"><p>The administrator will create the account and set its password upon approval. The new member starts as a Reseller.</p></div>
          <div className="member-modal-footer"><button type="button" className="member-cancel-btn" disabled={saving} onClick={closeForm}>Cancel</button><button type="submit" className="member-save-btn" disabled={saving || photoBusy || !safeInvitePhoto(form.profilePhoto) || packagesLoading || !!packagesError || !selectedPackage}><UserPlus size={17}/>{saving ? "Saving..." : editing ? "Save Changes" : "Submit Request"}</button></div>
        </form>
      </div></div>}
    </div>
  );
}
