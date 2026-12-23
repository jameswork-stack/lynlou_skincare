import { useState, useEffect, useRef } from "react";

import {
  collection,
  query,
  where,
  doc,
  onSnapshot,
  updateDoc,
  serverTimestamp,
} from "firebase/firestore";

import {
  ShoppingBag,
  Package,
  PackageCheck,
  Wallet,
  Users,
  Target,
  Medal,
  Pencil,
  Camera,
  KeyRound,
  Eye,
  EyeOff,
  Trophy,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  X,
} from "lucide-react";

import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from "firebase/auth";
import { auth, db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/memberDashboard.css";

// Resize locally and encode a small JPEG data URL; no Firebase Storage.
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
const safePhoto = value => typeof value === "string" && value.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";

const rankTargets = {
  "No Rank": { quantity: 5, next: "Reseller" },
  Reseller: { quantity: 10, next: "Dealer Tier 2" },
  "Dealer Tier 2": { quantity: 20, next: "Dealer Tier 1" },
  "Dealer Tier 1": { quantity: 100, next: "Distributor" },
  Distributor: { quantity: 100, next: null },
};

export default function MemberDashboard() {
  const { user, role } = useAuth();
  const [liveProfile, setLiveProfile] = useState(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({name:"",phoneNumber:""});
  const [profileBusy, setProfileBusy] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current: "", next: "", confirm: "" });
  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [passwordError, setPasswordError] = useState("");
  const [passwordNotice, setPasswordNotice] = useState("");
  const resetPasswordForm = () => {
    setShowPasswordForm(false);
    setPasswordForm({ current: "", next: "", confirm: "" });
    setVisiblePasswords({});
    setPasswordError("");
    setPasswordNotice("");
  };
  const [profileError, setProfileError] = useState("");
  const [profileNotice, setProfileNotice] = useState("");
  const [salesView, setSalesView] = useState(null);
  const lock = useRef(false);
  const fileInput = useRef(null);
  const activeUid = useRef(null);
  const currentProfile = liveProfile?.uid === user?.uid && role === "member" ? liveProfile : null;
  const photo = safePhoto(currentProfile?.profilePhoto);
  const initial = (currentProfile?.name?.trim() || "Member").charAt(0).toUpperCase();
  useEffect(() => {
    activeUid.current = role === "member" ? user?.uid || null : null;
    resetPasswordForm();
    setEditing(false); setProfileError(""); setProfileNotice(""); setSalesView(null);
    return () => { activeUid.current = null; };
  }, [user?.uid, role]);
  const openEditor = () => {
    if (!currentProfile || lock.current || rankError) return;
    resetPasswordForm();
    setForm({name:currentProfile.name || "",phoneNumber:currentProfile.phoneNumber || ""});
    setProfileError(""); setProfileNotice(""); setEditing(true);
  };
  const closeEditor = () => { if (!lock.current) { resetPasswordForm(); setEditing(false); } };
  useEffect(() => {
    if (!editing) return;
    const key = e => { if (e.key === "Escape") closeEditor(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editing]);
  useEffect(() => {
    if (!salesView) return;
    const key = e => { if (e.key === "Escape") setSalesView(null); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [salesView]);
  const uploadPhoto = async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !currentProfile || lock.current) return;
    const uid = user.uid;
    lock.current = true; setProfileBusy(true); setProfileError(""); setProfileNotice("");
    try {
      const profilePhoto = await compressProfilePhoto(file);
      if (activeUid.current !== uid) return;
      await updateDoc(doc(db,"users",uid), {profilePhoto, updatedAt:serverTimestamp()});
      if (activeUid.current === uid) setProfileNotice("Profile photo saved.");
    } catch (err) {
      if (activeUid.current === uid) setProfileError(err.code === "permission-denied" ? "Permission denied. Publish the profile edit Firestore rule." : err.message || "Unable to save photo.");
    } finally { lock.current = false; setProfileBusy(false); }
  };
  const saveProfile = async e => {
    e.preventDefault();
    if (!currentProfile || lock.current) return;
    const name = form.name.trim(), phoneNumber = form.phoneNumber.trim(), uid = user.uid;
    if (!name || name.length > 150 || !/^(09[0-9]{9}|\+639[0-9]{9})$/.test(phoneNumber)) { setProfileError("Enter your name and a valid Philippine phone number."); return; }
    lock.current = true; setProfileBusy(true); setProfileError(""); setProfileNotice("");
    try {
      await updateDoc(doc(db,"users",uid), {name,phoneNumber,updatedAt:serverTimestamp()});
      if (activeUid.current === uid) {setProfileNotice("Profile updated."); resetPasswordForm(); setEditing(false);}
    } catch(err) { if(activeUid.current === uid) setProfileError(err.code === "permission-denied" ? "Permission denied. Publish the profile edit Firestore rule." : "Unable to save profile. Check your connection."); }
    finally {lock.current = false; setProfileBusy(false);}
  };

  const savePassword = async e => {
    e.preventDefault();
    const account = auth.currentUser;
    if (lock.current || !currentProfile || role !== "member" || !account?.email || account.uid !== user?.uid) return;
    const { current, next, confirm } = passwordForm;
    setPasswordError(""); setPasswordNotice("");
    if (!current || !next || !confirm) { setPasswordError("Complete all password fields."); return; }
    if (next.length < 8) { setPasswordError("Use at least 8 characters for your new password."); return; }
    if (next === current) { setPasswordError("Choose a different password."); return; }
    if (next !== confirm) { setPasswordError("New passwords do not match."); return; }
    const uid = account.uid;
    lock.current = true; setProfileBusy(true);
    try {
      await reauthenticateWithCredential(account, EmailAuthProvider.credential(account.email, current));
      if (activeUid.current !== uid || auth.currentUser?.uid !== uid) return;
      await updatePassword(account, next);
      if (activeUid.current === uid) {
        resetPasswordForm();
        setPasswordNotice("Password changed successfully. Use your new password the next time you sign in.");
      }
    } catch (err) {
      if (activeUid.current === uid) {
        const messages = {
          "auth/invalid-credential": "Current password is incorrect.",
          "auth/wrong-password": "Current password is incorrect.",
          "auth/weak-password": "Choose a stronger new password.",
          "auth/password-does-not-meet-requirements": "New password does not meet the account password policy.",
          "auth/too-many-requests": "Too many attempts. Try again later.",
          "auth/network-request-failed": "Network error. Check your internet connection.",
          "auth/requires-recent-login": "Please sign in again before changing your password.",
          "auth/user-disabled": "This account has been disabled.",
        };
        setPasswordError(messages[err.code] || "Unable to change password. Please try again.");
        setPasswordForm({ current: "", next: "", confirm: "" });
        setVisiblePasswords({});
      }
    } finally { lock.current = false; setProfileBusy(false); }
  };

  const [products, setProducts] = useState([]);
  const [completedOrders, setCompletedOrders] = useState([]);
  const [groupData, setGroupData] = useState(null);
  const [teamPackageData, setTeamPackageData] = useState(null);
  const currentGroup = groupData?.uid === user?.uid ? groupData : null;
  const directMemberIds = Array.from(new Set((currentGroup?.invites || [])
    .filter(invite => invite.status === "approved" &&
      invite.inviterId === user?.uid &&
      typeof invite.memberUid === "string" &&
      invite.memberUid &&
      invite.memberUid !== user?.uid)
    .map(invite => invite.memberUid))).sort();
  const directMemberIdsKey = JSON.stringify(directMemberIds);
  const directInvitesReady = !!currentGroup && Array.isArray(currentGroup.invites);

  // Read only invitations created by this team leader.
  useEffect(() => {
    setGroupData(null);
    setTeamPackageData(null);
    if (!user?.uid || role !== "member") return;
    const uid = user.uid;
    let active = true;
    const sources = {
      invites: query(collection(db, "memberInvites"), where("inviterId", "==", uid)),
    };
    const stops = Object.entries(sources).map(([key, source]) => onSnapshot(source, snapshot => {
      if (!active) return;
      setGroupData(prev => ({
        ...(prev?.uid === uid ? prev : { uid }),
        [key]: snapshot.docs.map(d => ({ ...d.data(), id: d.id })),
        [key + "Error"]: "",
      }));
    }, err => {
      if (!active) return;
      console.error(`Group sales ${key}:`, err);
      setGroupData(prev => ({
        ...(prev?.uid === uid ? prev : { uid }),
        [key]: null,
        [key + "Error"]: "Unable to load group sales. Check connection and Firestore permissions.",
      }));
    }));
    return () => { active = false; stops.forEach(stop => stop()); };
  }, [user?.uid, role]);

  useEffect(() => {
    const uid = user?.uid;
      const memberIds = JSON.parse(directMemberIdsKey);
    if (!uid || role !== "member" || !directInvitesReady) return;
      if (!memberIds.length) return;

    let active = true;
    // One inviter per query keeps relationship checks within rules access limits.
    const chunks = memberIds.map(memberId => [memberId]);
    setTeamPackageData({ uid, memberIdsKey: directMemberIdsKey, invites: [], loading: true, error: "" });
    const chunkInvites = new Map();
    const chunkErrors = new Map();
    const unsubscribe = chunks.map((memberIds, index) =>
      onSnapshot(
        query(collection(db, "memberInvites"),
          where("inviterId", "==", memberIds[0]),
          where("status", "==", "approved")),
        snapshot => {
          if (!active) return;
          chunkErrors.delete(index);
          chunkInvites.set(index, snapshot.docs.map(document => ({
            ...document.data(),
            id: document.id,
          })));
          setTeamPackageData({
            uid,
            memberIdsKey: directMemberIdsKey,
            invites: Array.from(chunkInvites.values()).flat(),
            loading: chunkInvites.size + chunkErrors.size < chunks.length,
            error: chunkErrors.size
              ? "Unable to load team member package sales. Check connection and Firestore permissions."
              : "",
          });
        },
        error => {
          if (!active) return;
          console.error("Team member package sales:", memberIds[0], error.code, error.message);
          chunkErrors.set(index, error);
          setTeamPackageData({
            uid,
            memberIdsKey: directMemberIdsKey,
            invites: Array.from(chunkInvites.values()).flat(),
            loading: chunkInvites.size + chunkErrors.size < chunks.length,
            error: "Unable to load team member package sales. Check connection and Firestore permissions.",
          });
        }
      )
    );

    return () => {
      active = false;
      unsubscribe.forEach(stop => stop());
    };
  }, [user?.uid, role, directMemberIdsKey, directInvitesReady, currentGroup?.invitesError]);


  const [packageRankProducts, setPackageRankProducts] = useState([]);
  const [memberRank, setMemberRank] = useState("No Rank");

  const [rankLoading, setRankLoading] = useState(true);
  const [productsLoading, setProductsLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(true);

  const [productsError, setProductsError] = useState("");
  const [ordersError, setOrdersError] = useState("");
  const [rankError, setRankError] = useState("");

  const [showRequirements, setShowRequirements] = useState(false);

  // =================================
  // LOAD MEMBER RANK
  // =================================

  useEffect(() => {
    setLiveProfile(null);
    setPackageRankProducts([]);
    setMemberRank("No Rank");
    setRankError("");
    setRankLoading(true);

    if (!user?.uid || role !== "member") {
      setRankLoading(false);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(db, "users", user.uid),
      (snapshot) => {
        if (snapshot.exists() && snapshot.data().role === "member" && snapshot.data().blocked !== true) {
          setLiveProfile({...snapshot.data(), uid:user.uid});
          setPackageRankProducts(Array.isArray(snapshot.data().packageRankProducts) ? snapshot.data().packageRankProducts : []);
          setMemberRank(
            snapshot.data().rank ?? "No Rank"
          );
          setRankError("");
        } else {
          setLiveProfile(null);
          setPackageRankProducts([]);
          setRankError("Member profile not found.");
        }
        setRankLoading(false);
      },
      (error) => {
        setLiveProfile(null);
        setPackageRankProducts([]);
        console.error("Rank loading error:", error);
        setRankError("Unable to load rank.");
        setRankLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid, role]);

  // =================================
  // LOAD ALL ADMIN PRODUCTS
  // =================================

  useEffect(() => {
    setProducts([]);
    setProductsError("");

    if (!user?.uid || role !== "member") {
      setProductsLoading(false);
      return;
    }

    setProductsLoading(true);

    const unsubscribe = onSnapshot(
      collection(db, "products"),

      (snapshot) => {
        const productList = snapshot.docs.map(
          (document) => ({
            ...document.data(),
            id: document.id,
          })
        );

        productList.sort((a, b) =>
          (a.productName || "").localeCompare(
            b.productName || ""
          )
        );

        setProducts(productList);
        setProductsLoading(false);
        setProductsError("");
      },

      (error) => {
        console.error("Product loading error:", error);

        setProducts([]);
        setProductsError("Unable to load products.");
        setProductsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid, role]);

  // =================================
  // LOAD CURRENT MEMBER'S COMPLETED ORDERS
  // =================================

  useEffect(() => {
    setCompletedOrders([]);
    setOrdersError("");
    setShowRequirements(false);

    if (!user?.uid || role !== "member") {
      setOrdersLoading(false);
      return;
    }

    setOrdersLoading(true);

    const ordersQuery = query(
      collection(db, "orders"),
      where("memberId", "==", user.uid)
    );

    const unsubscribe = onSnapshot(
      ordersQuery,

      (snapshot) => {
        const orderList = snapshot.docs.map(
          (document) => ({
            ...document.data(),
            id: document.id,
          })
        );

        // ONLY COUNT COMPLETED ORDERS

        const completed = orderList.filter(
          (order) => order.status === "completed"
        );

        setCompletedOrders(completed);
        setOrdersLoading(false);
        setOrdersError("");
      },

      (error) => {
        console.error("Order loading error:", error);

        setCompletedOrders([]);
        setOrdersError("Unable to load completed orders.");
        setOrdersLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid, role]);

  // =================================
  // CALCULATE PURCHASED PRODUCT QUANTITIES
  // =================================

  const purchasedQuantities = new Map();

  let totalPurchasedQuantity = 0;

  let packageQuantity = 0;
  for (const item of packageRankProducts) {
    if (!item || typeof item.productId !== "string" || !item.productId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
    purchasedQuantities.set(item.productId, (purchasedQuantities.get(item.productId) || 0) + item.quantity);
    packageQuantity += item.quantity;
  }
  completedOrders.forEach((order) => {
    const items = Array.isArray(order.items)
      ? order.items
      : [];

    items.forEach((item) => {
      const productId = item?.productId;
      const quantity = item?.quantity;

      if (
        typeof productId !== "string" ||
        !productId ||
        !Number.isSafeInteger(quantity) ||
        quantity <= 0
      ) {
        return;
      }

      purchasedQuantities.set(
        productId,
        (purchasedQuantities.get(productId) || 0) + quantity
      );

      totalPurchasedQuantity += quantity;
    });
  });

  // =================================
  // CALCULATE INDIVIDUAL PRODUCT PROGRESS
  // =================================

  const stage = rankTargets[memberRank] || rankTargets["No Rank"];
  const TARGET_QUANTITY = stage.quantity;
  const highestRank = memberRank === "Distributor";
  const productRequirements = products.map((product) => {
    const purchased =
      purchasedQuantities.get(product.id) || 0;

    const remaining = Math.max(
      0,
      TARGET_QUANTITY - purchased
    );

    const creditedQuantity = Math.min(
      purchased,
      TARGET_QUANTITY
    );

    return {
      id: product.id,
      productName: product.productName,
      purchased,
      remaining,
      creditedQuantity,

      progress:
        (creditedQuantity / TARGET_QUANTITY) * 100,

      completed: purchased >= TARGET_QUANTITY,
    };
  });

  // =================================
  // TOTAL PROGRESS CALCULATION
  // =================================

  const totalProducts = products.length;

  const totalRequiredQuantity =
    totalProducts * TARGET_QUANTITY;

  const totalCreditedQuantity =
    productRequirements.reduce(
      (total, product) =>
        total + product.creditedQuantity,
      0
    );

  const completedProducts =
    productRequirements.filter(
      (product) => product.completed
    );

  const lackingProducts =
    productRequirements.filter(
      (product) => !product.completed
    );

  const remainingQuantity = lackingProducts.reduce(
    (total, product) => total + product.remaining,
    0
  );

  const progressPercentage =
    totalRequiredQuantity > 0
      ? (totalCreditedQuantity / totalRequiredQuantity) * 100
      : 0;

  const isTargetCompleted =
    totalProducts > 0 &&
    lackingProducts.length === 0;

  // Prevent rounding to 100% before all targets are met.

  const displayPercentage = isTargetCompleted
    ? 100
    : Math.min(99.99, Math.floor(progressPercentage * 100) / 100);

  const loading = productsLoading || ordersLoading || rankLoading;

  const error = productsError || ordersError || rankError;

  // =================================
  // SUMMARY CARDS
  // =================================

  // Each approved invitation is a distinct historical package sale.
  // Recalculate from existing records instead of incrementing a stored total.
  const packageSalesReady = role === "member" && !!currentProfile &&
    !rankError && !currentGroup?.invitesError && Array.isArray(currentGroup?.invites);
  const packageSales = (currentGroup?.invites || []).reduce((result, invite) => {
    if (invite.status !== "approved" || invite.inviterId !== user?.uid ||
        typeof invite.packageId !== "string" || !invite.packageId.trim()) return result;
    const cents = typeof invite.packagePrice === "number" && invite.packagePrice >= 0 &&
      Number.isSafeInteger(Math.round(invite.packagePrice * 100))
      ? Math.round(invite.packagePrice * 100) : null;
    if (cents === null) result.invalid++;
    else result.cents += cents;
    result.records.push({ ...invite, cents });
    return result;
  }, { cents: 0, invalid: 0, records: [] });
  packageSales.records.sort((a,b) => (b.approvedAt?.seconds || 0) - (a.approvedAt?.seconds || 0));
  const personalSalesReady = packageSalesReady;
  const formatSales = cents => new Intl.NumberFormat("en-PH", {
    style: "currency", currency: "PHP"
  }).format(cents / 100);
  const personalSalesLabel = formatSales(packageSales.cents);

  const teamPackageDataMatches = teamPackageData?.uid === user?.uid &&
    teamPackageData.memberIdsKey === directMemberIdsKey;
  const teamPackageInvites = teamPackageDataMatches ? teamPackageData.invites : [];
  const teamMemberSales = directMemberIds.map(memberId => {
    const memberInvite = (currentGroup?.invites || []).find(invite =>
      invite.status === "approved" &&
      invite.inviterId === user?.uid &&
      invite.memberUid === memberId
    );
    const records = teamPackageInvites.filter(invite =>
      invite.status === "approved" &&
      invite.inviterId === memberId &&
      typeof invite.packageId === "string" &&
      invite.packageId.trim()
    );
    const sales = records.reduce((result, invite) => {
      const cents = typeof invite.packagePrice === "number" && invite.packagePrice >= 0 &&
        Number.isSafeInteger(Math.round(invite.packagePrice * 100))
        ? Math.round(invite.packagePrice * 100) : null;
      if (cents === null) result.invalid++;
      else result.cents += cents;
      return result;
    }, { cents: 0, invalid: 0 });
    return {
      id: memberId,
      name: memberInvite?.fullName || "Member",
      packageCount: records.length,
      ...sales,
    };
  });
  const teamPackageSales = teamMemberSales.reduce((total, member) => ({
    cents: total.cents + member.cents,
    invalid: total.invalid + member.invalid,
  }), { cents: 0, invalid: 0 });
  const teamPackageSalesReady = !directMemberIds.length ||
    (teamPackageDataMatches && !teamPackageData.loading && !teamPackageData.error);
  const teamPackageError = teamPackageDataMatches ? teamPackageData.error : "";
  const groupError = currentGroup?.invitesError || teamPackageError || "";

  const groupSalesReady = personalSalesReady && teamPackageSalesReady;
  const groupSalesLabel = new Intl.NumberFormat("en-PH", {
    style: "currency", currency: "PHP"
  }).format((packageSales.cents + teamPackageSales.cents) / 100);

  const summaryCards = [
    {
      title: "Completed Orders",
      value: completedOrders.length,
      icon: PackageCheck,
      type: "completed",
    },
    {
      title: "Total Products Purchased",
      value: totalPurchasedQuantity,
      icon: ShoppingBag,
      type: "purchased",
    },
    {
      title: "Product Targets Achieved",
      value: highestRank ? "Achieved" : `${completedProducts.length} / ${totalProducts}`,
      icon: CheckCircle2,
      type: "target",
    },
    {
      title: "Remaining Quantity",
      value: highestRank ? 0 : remainingQuantity,
      icon: Target,
      type: "remaining",
    },
  ];

  return (
    <div className="member-dashboard-page">

      <img
        className="md-banner"
        src={`${import.meta.env.BASE_URL}lynlou-rewards-banner.png`}
        alt="Lynlou personal sales and group sales rewards"
      />

      <header className="md-hero md-profile-hero">
        <div className="md-profile-person">
          <div className="md-profile-avatar-column">
            <div className="md-avatar">{photo ? <img src={photo} alt="Your profile"/> : initial}</div>
          </div>
          <div className="md-welcome-info">
            <h1>{currentProfile?.name || "Member"}</h1>
            <p>{currentProfile?.phoneNumber || "No phone number"}</p>
            <p>Member ID: {typeof currentProfile?.memberNumber === "string" && /^[0-9]+$/.test(currentProfile.memberNumber) ? currentProfile.memberNumber.padStart(5, "0") : "—"}</p>
            <div className="md-profile-actions">
              <button type="button" className="md-edit-profile" disabled={!currentProfile || profileBusy} onClick={openEditor}><Pencil size={15}/> Edit Profile</button>
              <span className="md-rank-badge"><Medal size={19}/>{rankLoading ? "Loading..." : rankError ? "Rank unavailable" : memberRank}</span>
            </div>
            {!rankLoading && !rankError && packageQuantity > 0 && <p className="md-package-note">Rank progress includes {packageQuantity} pcs from your approved registration package.</p>}
          </div>
        </div>
      </header>
      {!editing && profileNotice && <p className="md-profile-notice" role="status">{profileNotice}</p>}
      {editing && currentProfile && <div className="md-profile-overlay" onClick={closeEditor}>
        <section className="md-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="md-edit-title" onClick={e=>e.stopPropagation()} style={{maxHeight:"90dvh",overflowY:"auto",boxSizing:"border-box"}}>
          <div className="md-profile-dialog-head"><h2 id="md-edit-title">Edit Profile</h2><button type="button" aria-label="Close" disabled={profileBusy} onClick={closeEditor}><X size={22}/></button></div>
          <div className="md-profile-upload">
            <div className="md-avatar">{photo ? <img src={photo} alt="Your profile"/> : initial}</div>
            <input type="file" accept="image/*" ref={fileInput} onChange={uploadPhoto} hidden disabled={profileBusy}/>
            <button type="button" className="md-edit-profile" disabled={profileBusy} onClick={()=>fileInput.current?.click()}><Camera size={17}/> {profileBusy ? "Saving..." : "Upload Photo"}</button>
            <small>Photo saves automatically after selection.</small>
          </div>
          {profileError && <p className="md-profile-error" role="alert">{profileError}</p>}
          {profileNotice && <p className="md-profile-notice" role="status">{profileNotice}</p>}
          <form className="md-profile-form" onSubmit={saveProfile}>
            <label htmlFor="md-profile-name">Full Name</label><input id="md-profile-name" autoFocus value={form.name} required maxLength={150} disabled={profileBusy} onChange={e=>setForm(f=>({...f,name:e.target.value}))}/>
            <label htmlFor="md-profile-phone">Phone Number</label><input id="md-profile-phone" type="tel" autoComplete="tel" required maxLength={13} value={form.phoneNumber} disabled={profileBusy} onChange={e=>setForm(f=>({...f,phoneNumber:e.target.value}))}/>
            <small>09XXXXXXXXX or +639XXXXXXXXX</small>
            <div className="md-profile-footer"><button type="button" disabled={profileBusy} onClick={closeEditor}>Close</button><button type="submit" disabled={profileBusy}>{profileBusy ? "Saving..." : "Save Changes"}</button></div>
          </form>
          <div style={{marginTop:18,paddingTop:16,borderTop:"1px solid #e8d3a2"}}>
            <button type="button" className="md-edit-profile" disabled={profileBusy} aria-expanded={showPasswordForm} aria-controls="md-password-form" onClick={() => {
              if (showPasswordForm) resetPasswordForm();
              else { resetPasswordForm(); setShowPasswordForm(true); }
            }}><KeyRound size={16}/> {showPasswordForm ? "Hide Change Password" : "Change Password"}</button>
            {passwordNotice && <p className="md-profile-notice" role="status">{passwordNotice}</p>}
            {showPasswordForm && <form id="md-password-form" className="md-profile-form" onSubmit={savePassword} style={{marginTop:14}}>
              {passwordError && <p className="md-profile-error" role="alert">{passwordError}</p>}
              {[{key:"current",label:"Current Password",autocomplete:"current-password"},{key:"next",label:"New Password",autocomplete:"new-password"},{key:"confirm",label:"Confirm New Password",autocomplete:"new-password"}].map(field => <div key={field.key} style={{display:"grid",gap:6}}>
                <label htmlFor={`md-password-${field.key}`}>{field.label}</label>
                <div style={{position:"relative"}}>
                  <input id={`md-password-${field.key}`} type={visiblePasswords[field.key] ? "text" : "password"} autoComplete={field.autocomplete} required minLength={field.key === "current" ? undefined : 8} disabled={profileBusy} value={passwordForm[field.key]} onChange={e=>{setPasswordForm(prev=>({...prev,[field.key]:e.target.value}));setPasswordError("");}} style={{width:"100%",boxSizing:"border-box",paddingRight:44}}/>
                  <button type="button" aria-label={`${visiblePasswords[field.key] ? "Hide" : "Show"} ${field.label.toLowerCase()}`} disabled={profileBusy} onClick={()=>setVisiblePasswords(prev=>({...prev,[field.key]:!prev[field.key]}))} style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",background:"transparent",border:0,color:"#957322",padding:4,cursor:"pointer",display:"flex"}}>{visiblePasswords[field.key] ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
                </div>
              </div>)}
              <small>Use at least 8 characters and choose a unique password.</small>
              <div className="md-profile-footer"><button type="button" disabled={profileBusy} onClick={resetPasswordForm}>Cancel</button><button type="submit" disabled={profileBusy}>{profileBusy ? "Updating..." : "Update Password"}</button></div>
            </form>}
          </div>
        </section>
      </div>}

      {/* PERSONAL AND GROUP SALES — above rank progress */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 12, width: "100%" }}>
        <button
          type="button"
          className="dashboard-summary-card md-sales-summary-card"
          onClick={() => setSalesView("personal")}
          aria-haspopup="dialog"
          aria-expanded={salesView === "personal"}
          aria-label="View personal approved package sales records"
        >
          <div className="dashboard-summary-icon completed"><Wallet size={26} /></div>
          <div className="dashboard-summary-info">
            <p>Total Personal Sales Invite</p>
            <h2>{personalSalesReady ? personalSalesLabel : "—"}</h2>
            <small className="md-sales-view-hint">
              {packageSalesReady
                ? `View ${packageSales.records.length} approved package record${packageSales.records.length === 1 ? "" : "s"}`
                : "View approved package records"}
            </small>
          </div>
        </button>
        <button
          type="button"
          className="dashboard-summary-card md-sales-summary-card"
          onClick={() => setSalesView("group")}
          aria-haspopup="dialog"
          aria-expanded={salesView === "group"}
          aria-label="View direct members and their personal sales"
        >
          <div className="dashboard-summary-icon completed"><Users size={26} /></div>
          <div className="dashboard-summary-info">
            <p>Total Group Sales</p>
            <h2>{groupSalesReady ? groupSalesLabel : "—"}</h2>
            <small className="md-sales-view-hint">View direct members' personal sales</small>
          </div>
        </button>
      </div>

      {salesView === "personal" && (
        <div className="md-profile-overlay" onClick={() => setSalesView(null)}>
          <section
            className="md-profile-dialog md-sales-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="md-personal-sales-title"
            onClick={event => event.stopPropagation()}
          >
            <div className="md-profile-dialog-head">
              <div>
                <h2 id="md-personal-sales-title">Personal Package Sales</h2>
                <p>Approved packages from members you invited.</p>
              </div>
              <button type="button" autoFocus aria-label="Close personal sales" onClick={() => setSalesView(null)}><X size={22}/></button>
            </div>
            <div className="md-sales-total">
              <span>Total Personal Sales</span>
              <strong>{personalSalesReady ? personalSalesLabel : "—"}</strong>
            </div>
            {!packageSalesReady ? (
              <p role="status">{currentGroup?.invitesError || "Loading approved package records..."}</p>
            ) : !packageSales.records.length ? (
              <p>No approved package records yet.</p>
            ) : (
              <div className="md-sales-record-list">
                {packageSales.records.map(invite => (
                  <article className="md-sales-record" key={invite.id}>
                    <div className="md-sales-record-info">
                      <strong>{invite.fullName || "Member"}</strong>
                      <span>{invite.packageName || "Registration package"}</span>
                      <small>Approved: {invite.approvedAt?.toDate?.().toLocaleDateString("en-PH", {timeZone:"Asia/Manila"}) || "—"}</small>
                      <small>Record ID: {invite.id}</small>
                    </div>
                    <strong className="md-sales-record-amount">
                      {invite.cents === null ? "Invalid amount" : formatSales(invite.cents)}
                    </strong>
                  </article>
                ))}
              </div>
            )}
            {packageSalesReady && packageSales.invalid > 0 && (
              <p className="md-sales-warning" role="status">
                {packageSales.invalid} record(s) have invalid amounts and are excluded from the total.
              </p>
            )}
          </section>
        </div>
      )}

      {salesView === "group" && (
        <div className="md-profile-overlay" onClick={() => setSalesView(null)}>
          <section
            className="md-profile-dialog md-sales-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="md-group-sales-title"
            onClick={event => event.stopPropagation()}
          >
            <div className="md-profile-dialog-head">
              <div>
                <h2 id="md-group-sales-title">Group Personal Sales</h2>
                <p>Your personal sales plus each direct member's personal sales.</p>
              </div>
              <button type="button" autoFocus aria-label="Close group sales" onClick={() => setSalesView(null)}><X size={22}/></button>
            </div>
            {!groupSalesReady ? (
              <p role={groupError ? "alert" : "status"}>{groupError || "Loading group sales..."}</p>
            ) : (
              <>
                <div className="md-sales-total">
                  <span>Total Group Sales</span>
                  <strong>{groupSalesLabel}</strong>
                </div>
                <div className="md-sales-record-list">
                  <article className="md-sales-record">
                    <div className="md-sales-record-info">
                      <strong>{currentProfile?.name || "Your personal sales"}</strong>
                      <span>Your approved invited packages</span>
                    </div>
                    <strong className="md-sales-record-amount">{formatSales(packageSales.cents)}</strong>
                  </article>
                  {teamMemberSales.map(member => (
                    <article className="md-sales-record" key={member.id}>
                      <div className="md-sales-record-info">
                        <strong>{member.name}</strong>
                        <span>{member.packageCount} approved package{member.packageCount === 1 ? "" : "s"}</span>
                      </div>
                      <strong className="md-sales-record-amount">{formatSales(member.cents)}</strong>
                    </article>
                  ))}
                  {!teamMemberSales.length && <p>No approved direct members yet.</p>}
                </div>
                {teamPackageSales.invalid > 0 && (
                  <p className="md-sales-warning" role="status">
                    {teamPackageSales.invalid} member package amount(s) are invalid and excluded from the total.
                  </p>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {groupError && <p className="md-profile-error" role="alert">{groupError}</p>}
      {/* LOADING AND ERROR */}

      {loading ? (
        <div className="dashboard-empty">
          Loading your purchase progress...
        </div>
      ) : error ? (
        <div className="dashboard-empty">
          {error}
        </div>
      ) : highestRank ? (
        <div className="purchase-progress-card">
          <div className="purchase-progress-header">
            <div className="purchase-progress-title">
              <Trophy size={32} className="purchase-complete-trophy" />
              <div><h2>Highest Rank Achieved</h2><p>Congratulations! You are a Distributor.</p></div>
            </div>
          </div>
          <div className="purchase-progress-information"><h3>100%</h3></div>
          <div className="purchase-progress-track" role="progressbar" aria-label="Highest rank achieved" aria-valuemin={0} aria-valuemax={100} aria-valuenow={100}>
            <div className="purchase-progress-fill completed" style={{ width: "100%" }} />
          </div>
        </div>
      ) : totalProducts === 0 ? (
        <div className="dashboard-empty">
          <Package size={40} />

          <p>No products available yet.</p>
        </div>
      ) : (
        <>

          {/* PRODUCT PURCHASE PROGRESS */}

          <button
            type="button"
            className="purchase-progress-card"
            onClick={() =>
              setShowRequirements(!showRequirements)
            }
            aria-expanded={showRequirements}
          >

            <div className="purchase-progress-header">

              <div className="purchase-progress-title">

                <div className="purchase-progress-icon">
                  <Target size={27} />
                </div>

                <div>
                  <h2>Progress to {stage.next}</h2>

                  <p>
                    Purchase {TARGET_QUANTITY} pieces of every product
                    to reach {stage.next}.
                  </p>
                </div>

              </div>

              {isTargetCompleted && (
                <Trophy
                  className="purchase-complete-trophy"
                  size={32}
                />
              )}

            </div>

            {/* PROGRESS PERCENTAGE */}

            <div className="purchase-progress-information">

              <h3>{displayPercentage}%</h3>

              <span>
                {totalCreditedQuantity} /{" "}
                {totalRequiredQuantity} required pieces
              </span>

            </div>

            {/* PROGRESS BAR */}

            <div
              className="purchase-progress-track"
              role="progressbar"
              aria-label="Product purchase progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercentage}
            >

              <div
                className={`purchase-progress-fill ${
                  isTargetCompleted ? "completed" : ""
                }`}
                style={{
                  width: `${progressPercentage}%`,
                }}
              />

            </div>

            <div className="purchase-progress-labels">
              <span>0%</span>
              <span>25%</span>
              <span>50%</span>
              <span>75%</span>
              <span>100%</span>
            </div>

            {/* PROGRESS DESCRIPTION */}

            {isTargetCompleted ? (
              <div className="purchase-completed-message">
                <CheckCircle2 size={20} />

                <span>
                  All product requirements met! Waiting for rank confirmation from the admin system.
                </span>
              </div>
            ) : (
              <div className="purchase-remaining-message">

                <strong>{remainingQuantity}</strong>{" "}
                more pieces needed to reach 100%.

              </div>
            )}

            {/* VIEW REQUIREMENTS */}

            <div className="purchase-progress-action">

              <span>
                {showRequirements
                  ? "Hide Product Requirements"
                  : "View Product Requirements"}
              </span>

              {showRequirements ? (
                <ChevronUp size={20} />
              ) : (
                <ChevronDown size={20} />
              )}

            </div>

          </button>

          {/* =================================
              LACKING PRODUCTS LIST
          ================================= */}

          {showRequirements && (
            <div className="product-requirements-card">

              <div className="product-requirements-header">

                <div>
                  <h2>Remaining Product Requirements</h2>

                  <p>
                    Products that still need purchases
                    to complete the target.
                  </p>
                </div>

                <button
                  type="button"
                  className="requirements-close-btn"
                  onClick={() =>
                    setShowRequirements(false)
                  }
                  aria-label="Close product requirements"
                >
                  <X size={22} />
                </button>

              </div>

              {lackingProducts.length === 0 ? (
                <div className="requirements-completed">

                  <Trophy size={45} />

                  <h3>All Products Completed!</h3>

                  <p>
                    You have purchased at least {TARGET_QUANTITY} pieces
                    of every available product.
                  </p>

                </div>
              ) : (
                <div className="requirements-list">

                  {lackingProducts.map((product) => (
                    <div
                      className="requirement-product-item"
                      key={product.id}
                    >

                      <div className="requirement-product-header">

                        <div className="requirement-product-name">

                          <div className="requirement-product-icon">
                            <Package size={23} />
                          </div>

                          <div>
                            <h3>{product.productName}</h3>

                            <p>
                              Target: {TARGET_QUANTITY} pieces
                            </p>
                          </div>

                        </div>

                        <span className="requirement-lacking-badge">

                          Need {product.remaining} more

                        </span>

                      </div>

                      {/* INDIVIDUAL PROGRESS BAR */}

                      <div className="requirement-progress-track">

                        <div
                          className="requirement-progress-fill"
                          style={{
                            width: `${product.progress}%`,
                          }}
                        />

                      </div>

                      <div className="requirement-product-footer">

                        <span>
                          {product.purchased} /{" "}
                          {TARGET_QUANTITY} purchased
                        </span>

                        <strong>
                          {product.progress}%
                        </strong>

                      </div>

                    </div>
                  ))}

                </div>
              )}

              {/* COMPLETED PRODUCTS */}

              {completedProducts.length > 0 && (
                <div className="completed-products-section">

                  <h3>
                    Completed Products (
                    {completedProducts.length})
                  </h3>

                  {completedProducts.map((product) => (
                    <div
                      className="completed-product-row"
                      key={product.id}
                    >

                      <CheckCircle2 size={20} />

                      <div>
                        <strong>
                          {product.productName}
                        </strong>

                        <p>
                          {product.purchased} pieces purchased
                        </p>
                      </div>

                      <span>Completed</span>

                    </div>
                  ))}

                </div>
              )}

            </div>
          )}

        </>
      )}

      {/* SUMMARY CARDS */}
      <h2 className="md-summary-heading">Purchase Summary</h2>

      <div className="member-dashboard-summary">

        {summaryCards.map((card) => {
          const Icon = card.icon;

          return (
            <div
              className="dashboard-summary-card"
              key={card.title}
            >

              <div
                className={`dashboard-summary-icon ${card.type}`}
              >
                <Icon size={26} />
              </div>

              <div className="dashboard-summary-info">
                <p>{card.title}</p>

                <h2>
                  {loading || error ? "—" : card.value}
                </h2>
              </div>

            </div>
          );
        })}

      </div>

    </div>
  );
}