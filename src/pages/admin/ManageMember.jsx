import { createPortal } from "react-dom";
import { useState, useEffect, useRef } from "react";

import {
  initializeApp,
  deleteApp,
} from "firebase/app";

import {
  initializeAuth,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  signOut,
} from "firebase/auth";

import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  runTransaction,
} from "firebase/firestore";

import {
  UserPlus,
  Users,
  Search,
  X,
  Eye,
  CheckCircle2,
  ArrowUpCircle,
  ClipboardList,
  MoreVertical, Pencil, Ban, Trash2, Unlock, Gift,
} from "lucide-react";

import {
  db,
  firebaseConfig,
} from "../../firebase";

import { useAuth } from "../../context/AuthContext";

import "../../styles/manageMember.css";
import AdminInvitePush from "./AdminInvitePush";

const DEFAULT_MEMBER_PASSWORD = "ilovelynlou143";
const RANKS = ["Reseller", "Dealer Tier 2", "Dealer Tier 1", "Distributor"];
const memberNumberCounterRef = doc(db, "counters", "memberNumbers");
const nextMemberNumber = (counter) => {
  const lastNumber = counter.exists() ? counter.data().lastNumber : 0;
  if (!Number.isSafeInteger(lastNumber) || lastNumber < 0 || lastNumber >= 99999) {
    throw new Error("MEMBER_COUNTER_INVALID");
  }
  const value = lastNumber + 1;
  return { value, memberNumber: String(value).padStart(5, "0") };
};
const getRank = (member) => member.rank ?? "No Rank";
const nextRank = (member) => {
  // Existing legacy profiles can still be promoted to the new starting rank.
  if (getRank(member) === "No Rank") return "Reseller";
  const index = RANKS.indexOf(getRank(member));
  return index >= 0 ? RANKS[index + 1] : undefined;
};

const inviteStatus = status => ({ pending: "Pending", approved: "Approved", disapproved: "Disapproved", draft: "Not submitted" }[status] || "Unknown");
const invitePrice = value => typeof value === "number" && Number.isFinite(value) ? new Intl.NumberFormat("en-PH", {style:"currency",currency:"PHP"}).format(value) : "—";
const safeInvitePhoto = value => typeof value === "string" && value.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";
// Compress local uploads to the same JPEG data URL accepted by the existing rules.
async function compressMemberPhoto(file) {
  if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Please select a JPG, PNG, or WebP image.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Please select an image smaller than 10 MB.");
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Unable to read this image. Choose another picture."));
      img.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error("Invalid image dimensions.");
    }
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image compression is not available in this browser.");
    // Preserve the original aspect ratio and reduce both dimensions and quality.
    for (const maxSide of [400, 320, 240, 180]) {
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.72, 0.60, 0.45]) {
        const result = canvas.toDataURL("image/jpeg", quality);
        if (safeInvitePhoto(result)) return result;
      }
    }
    throw new Error("Unable to compress this photo. Please choose a smaller image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function InvitePhoto({ value, name }) {
  const photo = safeInvitePhoto(value);
  return <div style={{position:"relative",width:112,height:112,borderRadius:"50%",overflow:"hidden",border:"2px solid #c49a43",background:"#fff5df",display:"grid",placeItems:"center",fontSize:36,color:"#805322",margin:"0 auto"}}>
    {(name?.trim() || "Member").charAt(0).toUpperCase()}
    {photo && <img key={photo} src={photo} alt="Member profile picture" onError={e=>{e.currentTarget.style.display="none";}} style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"cover"}}/>}
  </div>;
}

const inviteReviewFields = ["fullName", "email", "phoneNumber", "inviterId", "teamName", "packageId", "packageName", "packagePrice", "profilePhoto"];
// Package quantities are snapshotted at approval, never recalculated from later edits.
const readPackageLines = (data, invite) => {
  if (!data || data.packageName !== invite.packageName || data.price !== invite.packagePrice || !Array.isArray(data.products) || !data.products.length || data.products.length > 8) throw new Error("PACKAGE_CHANGED");
  const seen = new Set();
  return data.products.map(item => {
    if (!item || typeof item.productId !== "string" || !item.productId || item.productId.includes("/") || seen.has(item.productId) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 999) throw new Error("PACKAGE_CHANGED");
    seen.add(item.productId);
    return { productId: item.productId, quantity: item.quantity };
  });
};
const packageLinesMatch = (left, right) => {
  const normalize = lines => [...lines]
    .sort((a, b) => a.productId.localeCompare(b.productId));
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
};
const initialForm = {
  fullName: "",
  email: "",
  phoneNumber: "",
  packageId: "",
  profilePhoto: "",
};

export default function ManageMember() {
  const { role, user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [showRequests, setShowRequests] = useState(() => new URLSearchParams(window.location.search).get("requests") === "1");
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [requestsError, setRequestsError] = useState("");
  const [approvalError, setApprovalError] = useState("");

  useEffect(() => {
    if (role !== "admin" || !user?.uid) {
      setRequests([]);
      setRequestsLoading(false);
      return;
    }
    setRequestsLoading(true);
    return onSnapshot(collection(db, "memberInvites"), (snapshot) => {
      setRequests(snapshot.docs.map(d => ({ ...d.data(), id: d.id }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
      setRequestsError("");
      setRequestsLoading(false);
    }, err => {
      console.error("Invitation list error:", err);
      setRequests([]);
      setRequestsError("Unable to load invite requests. Check Firestore rules.");
      setRequestsLoading(false);
    });
  }, [role, user?.uid]);

  const [selectedInvite, setSelectedInvite] = useState(null);
  const [packagePreview, setPackagePreview] = useState(null);
  useEffect(() => {
    let active = true;
    setPackagePreview(null);
    if (!selectedInvite?.packageId || role !== "admin") return;
    (async () => {
      try {
        const snap = await getDocFromServer(doc(db, "packages", selectedInvite.packageId));
        const lines = readPackageLines(snap.data(), selectedInvite);
        const products = await Promise.all(lines.map(line => getDocFromServer(doc(db, "products", line.productId))));
        if (products.some(product => !product.exists())) throw new Error("PACKAGE_CHANGED");
        if (active) setPackagePreview({ invite: selectedInvite, lines, names: products.map(product => product.data().productName || product.id) });
      } catch (err) {
        console.error("Package preview:", err);
        if (active) setPackagePreview({ invite: selectedInvite, error: "Package unavailable or changed. Review the package and invitation before approving." });
      }
    })();
    return () => { active = false; };
  }, [selectedInvite, role]);
  const [inviteMenu, setInviteMenu] = useState(null);
  const [viewInviteId, setViewInviteId] = useState(null);
  const viewedInvite = requests.find(r => r.id === viewInviteId);
  useEffect(() => {
    if (!inviteMenu && !viewInviteId) return;
    const close = () => setInviteMenu(null);
    const key = e => { if (e.key === "Escape") { close(); setViewInviteId(null); } };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("click", close); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); window.removeEventListener("keydown", key); };
  }, [inviteMenu, viewInviteId]);
  useEffect(() => { if (!showRequests || role !== "admin") { setInviteMenu(null); setViewInviteId(null); } }, [showRequests, role, user?.uid]);
  const toggleInviteMenu = (e, request) => {
    e.stopPropagation(); setActionMenu(null);
    const rect = e.currentTarget.getBoundingClientRect();
    setInviteMenu(old => old?.id === request.id ? null : {id:request.id, left:Math.max(8,Math.min(rect.right-180,window.innerWidth-188)), top:Math.max(8,Math.min(rect.bottom+4,window.innerHeight-190))});
  };
  const disapproveInvite = async request => {
    setInviteMenu(null);
    if (role !== "admin" || !user?.uid || request.status !== "pending" || request.requestType !== "adminCreatesAccount" || actionLock.current || savingRef.current || promotionRef.current || showForm) return;
    if (!window.confirm(`Disapprove the invitation for ${request.fullName}? No account will be created.`)) return;
    actionLock.current = true; setActionBusy(true); setApprovalError(""); setSuccess("");
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db, "memberInvites", request.id);
        const snap = await tx.get(ref);
        if (!snap.exists() || snap.data().status !== "pending" || snap.data().requestType !== "adminCreatesAccount" || inviteReviewFields.some(k => snap.data()[k] !== request[k])) throw new Error("REQUEST_CHANGED");
        tx.update(ref, {status:"disapproved", disapprovedAt:serverTimestamp(), disapprovedBy:user.uid});
      });
      setSuccess(`Invitation for ${request.fullName} disapproved.`);
    } catch (err) {
      console.error("Disapprove invitation:", err);
      setApprovalError(err.message === "REQUEST_CHANGED" ? "The request has changed. Review it again." : err.code === "permission-denied" ? "Permission denied. Publish the disapproval rule." : "Unable to confirm disapproval. Check the latest request status before retrying.");
    } finally { actionLock.current = false; setActionBusy(false); }
  };
  const deleteInviteRequest = async request => {
    setInviteMenu(null);
    if (role !== "admin" || !user?.uid || actionLock.current || savingRef.current || promotionRef.current || showForm) return;
    if (!["pending", "disapproved", "draft", "approved"].includes(request.status)) {
      setApprovalError("This request has an unsupported status. Review it before deleting.");
      return;
    }
    const approved = request.status === "approved";
    const warning = approved
      ? "This permanently removes the registration package sales record. An approved request can only be removed here if the member profile no longer exists."
      : "This permanently removes the invitation request. No existing member or Authentication account will be deleted.";
    if (!window.confirm(`Delete the invitation request for ${request.fullName || "this member"}? ${warning}`)) return;
    actionLock.current = true;
    setActionBusy(true);
    setApprovalError("");
    setSuccess("");
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db, "memberInvites", request.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error("REQUEST_CHANGED");
        const current = snap.data();
        if (current.status !== request.status ||
            current.requestType !== request.requestType ||
            current.memberUid !== request.memberUid ||
            inviteReviewFields.some(k => current[k] !== request[k])) throw new Error("REQUEST_CHANGED");
        if (current.status === "approved") {
          // Only clean up approved history after the associated member profile is gone.
          const uid = current.memberUid || request.id;
          if (typeof uid !== "string" || !uid || uid.includes("/")) throw new Error("INVITE_LINK_INVALID");
          const profile = await tx.get(doc(db, "users", uid));
          if (profile.exists()) throw new Error("MEMBER_STILL_EXISTS");
        }
        tx.delete(ref);
      });
      setViewInviteId(null);
      setSuccess(`Invitation request for ${request.fullName || "this member"} deleted.`);
    } catch (err) {
      console.error("Delete invitation request:", err);
      setApprovalError(err.message === "MEMBER_STILL_EXISTS"
        ? "This approved invitation still has a registered member. Delete the member from the Member List to remove both records together."
        : err.message === "REQUEST_CHANGED" ? "The invitation changed or was already deleted. Review the latest request list."
        : err.message === "INVITE_LINK_INVALID" ? "Invalid member link. Check this invitation in Firestore."
        : err.code === "permission-denied" ? "Permission denied. Publish the admin request deletion rule first."
        : "Unable to confirm deletion. Check your connection and the latest request list before trying again.");
    } finally {
      actionLock.current = false;
      setActionBusy(false);
    }
  };
  const approveInvite = (request) => {
    if (role !== "admin" || savingRef.current || actionLock.current || promotionRef.current || showForm || request.status !== "pending") return;
    setInviteMenu(null); setViewInviteId(null);
    if (request.requestType !== "adminCreatesAccount") {
      setApprovalError("This is an old invitation with a pre-created Auth account. Resolve it using the previous approval workflow before migrating.");
      return;
    }
    resetPhotoUpload();
    setSelectedInvite(request);
    setForm({ ...initialForm, fullName: request.fullName, email: request.email, phoneNumber: request.phoneNumber });
    setError(""); setApprovalError(""); setSuccess("");
    setShowForm(true);
  };
  const [promoting, setPromoting] = useState(false);
  const promotionRef = useRef(false);
  const [promotionError, setPromotionError] = useState("");

  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const photoTaskRef = useRef(null);

  useEffect(() => {
    return () => { photoTaskRef.current = null; };
  }, [role, user?.uid]);

  const resetPhotoUpload = () => {
    photoTaskRef.current = null;
    setPhotoBusy(false);
    setPhotoError("");
  };

  const handleMemberPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || selectedInvite || savingRef.current || photoTaskRef.current) return;
    const task = Symbol("member-photo");
    photoTaskRef.current = task;
    setPhotoBusy(true);
    setPhotoError("");
    setForm(previous => ({ ...previous, profilePhoto: "" }));
    try {
      const photo = await compressMemberPhoto(file);
      if (photoTaskRef.current === task) {
        setForm(previous => ({ ...previous, profilePhoto: photo }));
      }
    } catch (err) {
      if (photoTaskRef.current === task) {
        setPhotoError(err.message || "Unable to prepare profile picture.");
      }
    } finally {
      if (photoTaskRef.current === task) {
        photoTaskRef.current = null;
        setPhotoBusy(false);
      }
    }
  };

  const removeMemberPhoto = () => {
    if (savingRef.current) return;
    resetPhotoUpload();
    setForm(previous => ({ ...previous, profilePhoto: "" }));
  };
  const [packages, setPackages] = useState([]);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [packagesError, setPackagesError] = useState("");
  useEffect(() => {
    setPackages([]);
    setPackagesError("");
    setPackagesLoading(true);
    if (role !== "admin" || !user?.uid) {
      setPackagesLoading(false);
      return;
    }

    return onSnapshot(collection(db, "packages"), snapshot => {
      const packageList = snapshot.docs
        .map(document => ({ ...document.data(), id: document.id }))
        .filter(item => typeof item.packageName === "string" &&
          item.packageName.trim() &&
          typeof item.price === "number" &&
          Number.isFinite(item.price) &&
          item.price >= 0)
        .sort((a, b) => a.packageName.localeCompare(b.packageName));
      setPackages(packageList);
      setPackagesLoading(false);
      setPackagesError("");
    }, err => {
      console.error("Member package list error:", err);
      setPackages([]);
      setPackagesLoading(false);
      setPackagesError("Unable to load packages. Check Firestore rules and your connection.");
    });
  }, [role, user?.uid]);
  const selectedPackage = packages.find(item => item.id === form.packageId);
  const selectedPackageKey = selectedPackage
    ? JSON.stringify({
      id: selectedPackage.id,
      packageName: selectedPackage.packageName,
      price: selectedPackage.price,
      products: selectedPackage.products ?? [],
    })
    : "";
  const [memberPackagePreview, setMemberPackagePreview] = useState(null);
  useEffect(() => {
    if (!showForm || selectedInvite || role !== "admin" || !selectedPackage) return;
    let active = true;
    (async () => {
      try {
        const snapshot = await getDocFromServer(doc(db, "packages", selectedPackage.id));
        if (!snapshot.exists()) throw new Error("PACKAGE_CHANGED");
        const data = snapshot.data();
        if (data.packageName !== selectedPackage.packageName || data.price !== selectedPackage.price) {
          throw new Error("PACKAGE_CHANGED");
        }
        const lines = readPackageLines(data, {
          packageName: selectedPackage.packageName,
          packagePrice: selectedPackage.price,
        });
        const selectedLines = readPackageLines(selectedPackage, {
          packageName: selectedPackage.packageName,
          packagePrice: selectedPackage.price,
        });
        if (!packageLinesMatch(lines, selectedLines)) throw new Error("PACKAGE_CHANGED");
        const products = await Promise.all(lines.map(line =>
          getDocFromServer(doc(db, "products", line.productId))
        ));
        if (products.some(product => !product.exists())) throw new Error("PACKAGE_PRODUCT_UNAVAILABLE");
        if (active) {
          setMemberPackagePreview({
            packageId: selectedPackage.id,
            selectionKey: selectedPackageKey,
            lines,
            names: products.map(product => product.data().productName || product.id),
          });
        }
      } catch (err) {
        console.error("New member package preview:", err);
        if (active) {
          setMemberPackagePreview({
            packageId: selectedPackage.id,
            selectionKey: selectedPackageKey,
            error: err.message === "PACKAGE_PRODUCT_UNAVAILABLE"
              ? "This package includes a product that is no longer available."
              : err.message === "PACKAGE_CHANGED"
                ? "This package has changed. Choose it again or update it in Packages."
                : err.code === "permission-denied"
                  ? "Permission denied while checking this package's products."
                  : "Unable to verify this package. Check your connection and try again.",
          });
        }
      }
    })();
    return () => { active = false; };
  }, [showForm, selectedInvite, role, selectedPackage, selectedPackageKey]);
  const memberPackagePreviewMatches = memberPackagePreview?.selectionKey === selectedPackageKey;
  const memberPackagePreviewReady = memberPackagePreviewMatches &&
    Array.isArray(memberPackagePreview?.lines) &&
    !memberPackagePreview.error;
  const [search, setSearch] = useState("");
  const [memberFilter, setMemberFilter] = useState("all");
  const [rankFilter, setRankFilter] = useState("all");
  const [actionMenu, setActionMenu] = useState(null);
  const [viewProfileId, setViewProfileId] = useState(null);
  const viewedProfile = members.find(member => member.id === viewProfileId);
  useEffect(() => {
    setViewProfileId(null);
  }, [role, user?.uid]);
  useEffect(() => {
    if (!viewProfileId) return;
    const close = e => { if (e.key === "Escape") setViewProfileId(null); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [viewProfileId]);
  const [viewTeamId, setViewTeamId] = useState(null);
  const [teamSearch, setTeamSearch] = useState("");

  useEffect(() => {
    if (!viewTeamId) return;
    const closeOnEscape = e => {
      if (e.key === "Escape") setViewTeamId(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [viewTeamId]);

  useEffect(() => {
    if (role !== "admin") setViewTeamId(null);
  }, [role, user?.uid]);
  const [editMember, setEditMember] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", phoneNumber: "" });
  const [editPhoto, setEditPhoto] = useState("");
  const [editPhotoBusy, setEditPhotoBusy] = useState(false);
  const [editPhotoError, setEditPhotoError] = useState("");
  const editPhotoTaskRef = useRef(null);

  useEffect(() => {
    return () => { editPhotoTaskRef.current = null; };
  }, [role, user?.uid]);

  const resetEditPhoto = () => {
    editPhotoTaskRef.current = null;
    setEditPhoto("");
    setEditPhotoBusy(false);
    setEditPhotoError("");
  };

  const openEdit = member => {
    if (role !== "admin" || actionLock.current || savingRef.current || promotionRef.current) return;
    resetEditPhoto();
    setActionMenu(null);
    setMemberActionError("");
    setEditMember(member);
    setEditForm({ name: member.name || "", phoneNumber: member.phoneNumber || "" });
  };

  const closeEdit = () => {
    if (actionLock.current) return;
    resetEditPhoto();
    setEditMember(null);
    setMemberActionError("");
  };

  const handleEditPhoto = async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editMember || role !== "admin" || actionLock.current || editPhotoTaskRef.current) return;
    const task = Symbol("edit-member-photo");
    editPhotoTaskRef.current = task;
    setEditPhotoBusy(true);
    setEditPhotoError("");
    setMemberActionError("");
    try {
      const photo = await compressMemberPhoto(file);
      if (editPhotoTaskRef.current === task) setEditPhoto(photo);
    } catch (err) {
      if (editPhotoTaskRef.current === task) setEditPhotoError(err.message || "Unable to prepare profile picture.");
    } finally {
      if (editPhotoTaskRef.current === task) {
        editPhotoTaskRef.current = null;
        setEditPhotoBusy(false);
      }
    }
  };
  const [actionBusy, setActionBusy] = useState(false);
  const actionLock = useRef(false);
  const [memberActionError, setMemberActionError] = useState("");
  const [rewardMember, setRewardMember] = useState(null);
  const [rewardForm, setRewardForm] = useState({ rewardName: "", rewardDetails: "" });
  const [rewardError, setRewardError] = useState("");

  const openReward = member => {
    if (role !== "admin" || actionLock.current || savingRef.current || promotionRef.current) return;
    setActionMenu(null);
    setRewardMember(member);
    setRewardForm({ rewardName: "", rewardDetails: "" });
    setRewardError("");
    setSuccess("");
  };
  const closeReward = () => {
    if (!actionLock.current) setRewardMember(null);
  };
  const saveReward = async e => {
    e.preventDefault();
    if (role !== "admin" || !user?.uid || !rewardMember || actionLock.current || savingRef.current || promotionRef.current) return;
    const rewardName = rewardForm.rewardName.trim();
    const rewardDetails = rewardForm.rewardDetails.trim();
    if (!rewardName || rewardName.length > 150 || !rewardDetails || rewardDetails.length > 2000) {
      setRewardError("Enter a reward name and details within the allowed lengths.");
      return;
    }
    actionLock.current = true;
    setActionBusy(true);
    setRewardError("");
    try {
      const memberRef = doc(db, "users", rewardMember.id);
      const rewardRef = doc(collection(db, "rewards"));
      await runTransaction(db, async tx => {
        const snap = await tx.get(memberRef);
        if (!snap.exists() || snap.data().role !== "member") throw new Error("MEMBER_NOT_FOUND");
        tx.set(rewardRef, { memberId: rewardMember.id, rewardName, rewardDetails, createdBy: user.uid, createdAt: serverTimestamp() });
      });
      setSuccess(`Reward added for ${rewardMember.name}.`);
      setRewardMember(null);
      setRewardForm({ rewardName: "", rewardDetails: "" });
    } catch (err) {
      console.error("Reward creation error:", err);
      setRewardError(err.message === "MEMBER_NOT_FOUND" ? "This member is no longer registered." : err.code === "permission-denied" ? "Permission denied. Publish the rewards Firestore rules." : "Unable to confirm reward creation. Check your connection and the member's rewards before retrying.");
    } finally {
      actionLock.current = false;
      setActionBusy(false);
    }
  };

  useEffect(() => {
    if (!actionMenu) return;
    const close = () => setActionMenu(null);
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
  }, [actionMenu]);

  const toggleActions = (e, member) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setActionMenu(old => old?.id === member.id ? null : {
      id: member.id, left: Math.max(8, Math.min(rect.right - 210, window.innerWidth - 218)),
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 330))
    });
  };

  const changeMember = async (member, action, changes = {}) => {
    if (role !== "admin" || !user?.uid || actionLock.current || savingRef.current || promotionRef.current || member.id === user.uid) return false;
    setActionMenu(null);
    if (action === "delete" && !window.confirm(`Delete ${member.name}'s app profile and their own approved invitation record? Related package sales will be removed permanently. Order history and invitations made by this member will remain. Delete the Authentication account separately in Firebase Console.`)) return false;
    if (action === "block" && !window.confirm(`Block ${member.name} from using the app?`)) return false;
    actionLock.current = true; setActionBusy(true); setMemberActionError(""); setSuccess("");
    try {
      // Use an authoritative server query instead of the possibly stale request list.
      // New approved invitations cannot be created for an existing profile under the current rules.
      const linkedRequests = action === "delete"
        ? await getDocsFromServer(query(collection(db, "memberInvites"), where("memberUid", "==", member.id)))
        : null;

      await runTransaction(db, async tx => {
        const ref = doc(db, "users", member.id);
        const snap = await tx.get(ref);
        if (!snap.exists() || snap.data().role !== "member") throw new Error("MEMBER_CHANGED");
        const current = snap.data();
        if (action === "delete") {
          const requestIds = new Set(linkedRequests.docs.map(request => request.id));
          // Also check the stored request ID and legacy invitations keyed by the member UID.
          if (typeof current.inviteRequestId === "string" && current.inviteRequestId) {
            if (current.inviteRequestId.includes("/")) throw new Error("INVITE_LINK_INVALID");
            requestIds.add(current.inviteRequestId);
          }
          requestIds.add(member.id);

          // Read every candidate before any write, and verify the link at commit time.
          const inviteSnapshots = await Promise.all([...requestIds].map(id =>
            tx.get(doc(db, "memberInvites", id))
          ));
          const approvedRefs = [];
          for (const invitation of inviteSnapshots) {
            if (!invitation.exists()) continue;
            const data = invitation.data();
            if (data.status !== "approved") {
              // An explicit profile link must not point at an unapproved request.
              if (invitation.id === current.inviteRequestId) throw new Error("INVITE_LINK_INVALID");
              continue;
            }
            const linkedUid = data.memberUid || invitation.id;
            if (linkedUid !== member.id) {
              if (invitation.id === current.inviteRequestId) throw new Error("INVITE_LINK_INVALID");
              continue;
            }
            approvedRefs.push(invitation.ref);
          }
          // Both profile and approved request(s) are removed atomically.
          for (const inviteRef of approvedRefs) tx.delete(inviteRef);
          tx.delete(ref);
        }
        else if (action === "edit") {
          if (current.name !== member.name || current.phoneNumber !== member.phoneNumber) throw new Error("MEMBER_CHANGED");
          // Do not overwrite a photo that changed after the admin opened this form.
          if (Object.prototype.hasOwnProperty.call(changes, "profilePhoto") &&
              (current.profilePhoto ?? "") !== (member.profilePhoto ?? "")) throw new Error("MEMBER_CHANGED");
          tx.update(ref, { ...changes, updatedAt: serverTimestamp() });
        } else {
          if (!!current.blocked !== !!member.blocked) throw new Error("MEMBER_CHANGED");
          tx.update(ref, { blocked: action === "block", updatedAt: serverTimestamp() });
        }
      });
      setSuccess(action === "delete" ? `${member.name}: app profile and any linked approved invitation history deleted. Remove their Auth account in Firebase Console.` : action === "edit" ? "Member information updated." : `${member.name} was ${action === "block" ? "blocked" : "unblocked"}.`);
      return true;
    } catch (err) {
      console.error("Member action failed:", err);
      setMemberActionError(err.message === "MEMBER_CHANGED" ? "Member changed. Refresh and try again."
        : err.message === "INVITE_LINK_INVALID" ? "The member's invitation link is inconsistent. No records were deleted. Check the member and invitation in Firestore."
        : action === "delete" && err.code === "permission-denied" ? "Permission denied. Publish the approved invitation deletion rule, then try again."
        : "Unable to save changes. Check your connection and Firestore rules.");
      return false;
    } finally { actionLock.current = false; setActionBusy(false); }
  };

  const saveEdit = async e => {
    e.preventDefault();
    if (!editMember || role !== "admin" || actionLock.current || editPhotoTaskRef.current || editPhotoBusy) return;
    if (editPhotoError || (editPhoto && !safeInvitePhoto(editPhoto))) {
      setMemberActionError("Choose a valid profile picture or cancel the replacement before saving.");
      return;
    }
    const name = editForm.name.trim(), phoneNumber = editForm.phoneNumber.trim();
    if (!name || name.length > 150 || !/^(09[0-9]{9}|\+639[0-9]{9})$/.test(phoneNumber)) {
      setMemberActionError("Enter a valid full name and Philippine mobile number."); return;
    }
    const changes = { name, phoneNumber };
    // Leave the existing Firestore photo untouched unless a replacement was chosen.
    if (editPhoto) changes.profilePhoto = editPhoto;
    if (await changeMember(editMember, "edit", changes)) closeEdit();
  };

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // LOAD MEMBER LIST

  useEffect(() => {
    if (role !== "admin") {
      setMembers([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const membersQuery = query(
      collection(db, "users"),
      where("role", "==", "member")
    );

    const unsubscribe = onSnapshot(
      membersQuery,
      (snapshot) => {
        const memberList = snapshot.docs.map((document) => ({
          ...document.data(),
          id: document.id,
        }));

        memberList.sort(
          (a, b) =>
            (b.createdAt?.seconds || 0) -
            (a.createdAt?.seconds || 0)
        );

        setMembers(memberList);
        setListError("");
        setLoading(false);
      },
      (err) => {
        console.error(err);

        setListError(
          "Unable to load members. Please check your access."
        );

        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [role]);

  // HANDLE INPUT CHANGES

  const handleChange = (e) => {
    const { name, value } = e.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));

    setError("");
  };

  // OPEN ADD MEMBER FORM

  const openForm = () => {
    resetPhotoUpload();
    setSelectedInvite(null);
    setForm(initialForm);
    setError("");
    setSuccess("");
    setShowForm(true);
  };

  // CLOSE ADD MEMBER FORM

  const closeForm = () => {
    if (savingRef.current) return;
    resetPhotoUpload();

    setShowForm(false);
    setSelectedInvite(null);
    setForm(initialForm);
    setError("");
  };

  // CREATE MEMBER ACCOUNT

  const handleAddMember = async (e) => {
    e.preventDefault();

    if (savingRef.current || actionLock.current || promotionRef.current) return;

    setError("");
    setSuccess("");
    if (selectedInvite?.packageId && (packagePreview?.invite !== selectedInvite || !packagePreview.lines)) {
      setError("Wait for a valid package preview before approving."); return;
    }

    if (role !== "admin") {
      setError("Only administrators can add members.");
      return;
    }

    if (!selectedInvite) {
      if (photoTaskRef.current || photoBusy) {
        setError("Please wait for the profile picture to finish compressing.");
        return;
      }
      if (photoError || (form.profilePhoto && !safeInvitePhoto(form.profilePhoto))) {
        setError("Please choose a valid profile picture or remove it before saving.");
        return;
      }
      if (packagesLoading) {
        setError("Wait for the package list to finish loading.");
        return;
      }
      if (packagesError) {
        setError(packagesError);
        return;
      }
      if (!selectedPackage) {
        setError("Select an available package for the new member.");
        return;
      }
      if (!memberPackagePreviewReady) {
        setError(memberPackagePreviewMatches && memberPackagePreview?.error
          ? memberPackagePreview.error
          : "Wait for the selected package's included products to finish loading.");
        return;
      }
    }

    const fullName = form.fullName.trim();
    const email = form.email.trim().toLowerCase();
    const phoneNumber = form.phoneNumber.trim();
    const password = DEFAULT_MEMBER_PASSWORD;
    const directProfilePhoto = selectedInvite ? "" : safeInvitePhoto(form.profilePhoto);

    // VALIDATION

    if (
      !fullName ||
      !email ||
      !phoneNumber
    ) {
      setError("Please complete all required fields.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Please enter a valid email address.");
      return;
    }

    if (!/^(09[0-9]{9}|\+639[0-9]{9})$/.test(phoneNumber)) {
      setError("Please enter a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX).");
      return;
    }

    if (password.length < 6) {
      setError(
        "Password must contain at least 6 characters."
      );
      return;
    }

    const emailExists = members.some(
      (member) =>
        member.email?.toLowerCase() === email
    );

    if (emailExists) {
      setError("This email is already registered.");
      return;
    }

    savingRef.current = true;
    setSaving(true);

    let secondaryApp = null;
    let secondaryAuth = null;
    let newUser = null;
    let profileRef = null;
    let profileSaved = false;

    try {
      // CREATE TEMPORARY FIREBASE INSTANCE
      // This keeps the administrator logged in.

      secondaryApp = initializeApp(
        firebaseConfig,
        `member-creation-${crypto.randomUUID()}`
      );

      secondaryAuth = initializeAuth(
        secondaryApp,
        {
          persistence: inMemoryPersistence,
        }
      );

      // CREATE FIREBASE AUTHENTICATION ACCOUNT

      const userCredential =
        await createUserWithEmailAndPassword(
          secondaryAuth,
          email,
          password
        );

      newUser = userCredential.user;

      // SAVE MEMBER PROFILE IN FIRESTORE
      // Uses the main database with the admin session.

      profileRef = doc(db, "users", newUser.uid);

      const newProfile = {
        uid: newUser.uid,
        name: fullName,
        email: newUser.email || email,
        phoneNumber,
        role: "member",
        rank: "Reseller",
        createdAt: serverTimestamp(),
      };
      if (selectedInvite) {
        const inviteRef = doc(db, "memberInvites", selectedInvite.id);
        await runTransaction(db, async transaction => {
          const invite = await transaction.get(inviteRef);
          const existing = await transaction.get(profileRef);
          if (!invite.exists() || invite.data().status !== "pending" || invite.data().requestType !== "adminCreatesAccount" || existing.exists()) throw new Error("REQUEST_CHANGED");
          const data = invite.data();
          if (data.email !== email || data.fullName !== fullName || data.phoneNumber !== phoneNumber || inviteReviewFields.some(k => data[k] !== selectedInvite[k])) throw new Error("REQUEST_CHANGED");
          const counter = await transaction.get(memberNumberCounterRef);
          const allocation = nextMemberNumber(counter);
          let packageCredit = {};
          if (data.packageId) {
            const packageSnap = await transaction.get(doc(db, "packages", data.packageId));
            const lines = readPackageLines(packageSnap.data(), data);
            if (JSON.stringify(lines) !== JSON.stringify(packagePreview.lines)) throw new Error("PACKAGE_CHANGED");
            for (const line of lines) {
              const product = await transaction.get(doc(db, "products", line.productId));
              if (!product.exists()) throw new Error("PACKAGE_CHANGED");
            }
            packageCredit = { packageRankProducts: lines };
          }
          transaction.set(memberNumberCounterRef, { lastNumber: allocation.value, lastMemberUid: newUser.uid, updatedAt: serverTimestamp() });
          transaction.set(profileRef, { ...newProfile, memberNumber: allocation.memberNumber, inviterId: data.inviterId, teamName: data.teamName, inviteRequestId: invite.id, ...packageCredit, ...(safeInvitePhoto(data.profilePhoto) ? {profilePhoto: safeInvitePhoto(data.profilePhoto)} : {}) });
          transaction.update(inviteRef, { status: "approved", approvedAt: serverTimestamp(), approvedBy: user.uid, memberUid: newUser.uid });
        });
      } else {
        await runTransaction(db, async transaction => {
          const [existing, counter] = await Promise.all([
            transaction.get(profileRef),
            transaction.get(memberNumberCounterRef),
          ]);
          if (existing.exists()) throw new Error("PROFILE_EXISTS");
          const allocation = nextMemberNumber(counter);
          const packageRef = doc(db, "packages", form.packageId);
          const packageSnap = await transaction.get(packageRef);
          const packageData = packageSnap.data();
          if (!packageSnap.exists() ||
              packageData.packageName !== selectedPackage.packageName ||
              packageData.price !== selectedPackage.price) {
            throw new Error("PACKAGE_CHANGED");
          }
          const packageLines = readPackageLines(packageData, {
            packageName: selectedPackage.packageName,
            packagePrice: selectedPackage.price,
          });
          const selectedPackageLines = readPackageLines(selectedPackage, {
            packageName: selectedPackage.packageName,
            packagePrice: selectedPackage.price,
          });
          if (!packageLinesMatch(packageLines, selectedPackageLines)) {
            throw new Error("PACKAGE_CHANGED");
          }
          for (const line of packageLines) {
            const product = await transaction.get(doc(db, "products", line.productId));
            if (!product.exists()) throw new Error("PACKAGE_PRODUCT_UNAVAILABLE");
          }
          transaction.set(memberNumberCounterRef, { lastNumber: allocation.value, lastMemberUid: newUser.uid, updatedAt: serverTimestamp() });
          transaction.set(profileRef, {
            ...newProfile,
            memberNumber: allocation.memberNumber,
            packageId: packageSnap.id,
            packageName: packageData.packageName,
            packagePrice: packageData.price,
            packageRankProducts: packageLines,
            ...(directProfilePhoto ? { profilePhoto: directProfilePhoto } : {}),
          });
        });
      }

      profileSaved = true;
      setSelectedInvite(null);

      // RESET FORM

      setForm(initialForm);
      setShowForm(false);

      setSuccess(
        `${fullName} was successfully added as a member.`
      );
    } catch (err) {
      console.error("Member creation error:", err);

      // HANDLE PARTIALLY CREATED ACCOUNTS

      if (newUser && !profileSaved && profileRef) {
        let profileExists = null;

        try {
          const snapshot =
            await getDocFromServer(profileRef);

          profileExists = snapshot.exists();
        } catch (checkError) {
          console.error(checkError);
        }

        // The profile may have been saved despite
        // a connection error.

        if (profileExists === true) {
          setForm(initialForm);
          setShowForm(false);
          setSelectedInvite(null);

          setSuccess(
            `${fullName} was successfully added as a member.`
          );

          return;
        }

        // Roll back Authentication only if we
        // confirmed the Firestore profile is missing.

        if (profileExists === false) {
          try {
            await deleteUser(newUser);
          } catch (rollbackError) {
            console.error(rollbackError);

            setError(
              "Account creation was incomplete. " +
              "Please check Firebase Authentication " +
              "before trying again."
            );

            return;
          }
        } else {
          setError(
            "Unable to confirm account creation. " +
            "Please check Firebase Authentication " +
            "and Firestore before trying again."
          );

          return;
        }
      }

      if (err.message === "PACKAGE_CHANGED") { setError("The selected package changed or contains unavailable products. Choose a current package and try again."); return; }
      if (err.message === "PACKAGE_PRODUCT_UNAVAILABLE") { setError("This package includes a product that is no longer available. Update the package before adding the member."); return; }
      if (err.message === "REQUEST_CHANGED") { setError("The invitation changed or was already reviewed. Close this form and review the latest request."); return; }
      if (err.message === "MEMBER_COUNTER_INVALID") { setError("Unable to assign a member ID because the member number counter is invalid or the five-digit limit has been reached. Ask an administrator to check counters/memberNumbers."); return; }
      switch (err.code) {
        case "auth/email-already-in-use":
          setError("This email is already registered.");
          break;

        case "auth/invalid-email":
          setError("Invalid email address.");
          break;

        case "auth/weak-password":
          setError("The configured default password is too weak. Ask the administrator to update it.");
          break;

        case "auth/password-does-not-meet-requirements":
          setError(
            "The configured default password does not meet the required password policy."
          );
          break;

        case "auth/operation-not-allowed":
          setError(
            "Email/Password authentication is not enabled."
          );
          break;

        case "auth/network-request-failed":
          setError(
            "Network error. Check your internet connection."
          );
          break;

        case "permission-denied":
          setError(
            "Permission denied. Please check Firestore rules."
          );
          break;

        case "auth/too-many-requests":
          setError(
            "Too many requests. Please try again later."
          );
          break;

        default:
          setError("Unable to add member. Please try again.");
      }
    } finally {
      // REMOVE TEMPORARY FIREBASE SESSION

      if (secondaryAuth) {
        await signOut(secondaryAuth).catch(console.error);
      }

      if (secondaryApp) {
        await deleteApp(secondaryApp).catch(console.error);
      }

      savingRef.current = false;
      setSaving(false);
    }
  };

  // PROMOTE MEMBER ONE RANK AT A TIME
  const handlePromote = async (member) => {
    if (role !== "admin" || promotionRef.current || savingRef.current) return;
    const currentRank = getRank(member);
    const targetRank = nextRank(member);
    if (!targetRank) return;
    if (!window.confirm(`Promote ${member.name} from ${currentRank} to ${targetRank}?`)) return;

    promotionRef.current = true;
    setPromoting(true);
    setPromotionError("");
    setSuccess("");
    try {
      const memberRef = doc(db, "users", member.id);
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(memberRef);
        if (!snapshot.exists() || snapshot.data().role !== "member") {
          throw new Error("MEMBER_NOT_FOUND");
        }
        if (getRank(snapshot.data()) !== currentRank) {
          throw new Error("RANK_CHANGED");
        }
        transaction.update(memberRef, {
          rank: targetRank,
          rankUpdatedAt: serverTimestamp(),
        });
      });
      setSuccess(`${member.name} was promoted to ${targetRank}.`);
    } catch (err) {
      console.error("Promotion error:", err);
      setPromotionError(err.message === "RANK_CHANGED"
        ? "The rank has changed. Please check the latest member list."
        : err.code === "permission-denied"
          ? "Permission denied. Please check your Firestore rank rules."
          : "Unable to promote member. Please try again.");
    } finally {
      promotionRef.current = false;
      setPromoting(false);
    }
  };

  // COUNT DIRECT REGISTERED TEAM MEMBERS BY INVITER UID.
  // Approved legacy invitations are supported when their member profile exists.
  const memberIds = new Set(members.map(member => member.id));
  const inviterByMember = new Map();
  members.forEach(member => {
    if (memberIds.has(member.inviterId) && member.inviterId !== member.id) {
      inviterByMember.set(member.id, member.inviterId);
    }
  });
  requests.forEach(request => {
    const memberId = request.memberUid || request.id;
    if (request.status === "approved" && memberIds.has(memberId) &&
        memberIds.has(request.inviterId) && memberId !== request.inviterId &&
        !inviterByMember.has(memberId)) {
      inviterByMember.set(memberId, request.inviterId);
    }
  });
  // Direct admin registrations are team leaders even with zero downlines.
  // Match the All Upline List report, excluding invited and legacy invited profiles.
  const approvedInviteMemberIds = new Set(requests
    .filter(request => request.status === "approved")
    .map(request => request.memberUid || request.id));
  const directLeaderIds = new Set(members
    .filter(member => !member.inviterId && !member.inviteRequestId && !approvedInviteMemberIds.has(member.id))
    .map(member => member.id));
  // Keep downline counts for every inviter, even if they are not a direct leader.
  const teamCounts = new Map([...directLeaderIds].map(id => [id, 0]));
  inviterByMember.forEach(inviterId => {
    teamCounts.set(inviterId, (teamCounts.get(inviterId) || 0) + 1);
  });
  const teamLeaderCount = directLeaderIds.size;
  // Display each leader's own team name without overwriting their inviter's team.
  const displayTeamName = member => !requestsLoading && !requestsError && directLeaderIds.has(member.id)
    ? `${member.name || "Unknown member"} (leader)`
    : (member.teamName || "—");
  // Use the same UID mapping as the team leader filter and count.
  const viewedLeader = members.find(member => member.id === viewTeamId);
  const viewedTeam = members.filter(member => inviterByMember.get(member.id) === viewTeamId);
  const visibleTeam = viewedTeam.filter(member => {
    const keyword = teamSearch.trim().toLowerCase();
    return [member.name, member.email, member.phoneNumber, getRank(member), member.blocked ? "Blocked" : "Active"]
      .some(value => String(value || "").toLowerCase().includes(keyword));
  });
  const filterLoading = memberFilter === "leaders" && requestsLoading;
  const filterError = memberFilter === "leaders" ? requestsError : "";

  // SEARCH MEMBER

  const filteredMembers = members.filter((member) => {
    const keyword = search.trim().toLowerCase();
    if (memberFilter === "leaders" && !directLeaderIds.has(member.id)) return false;
    if (rankFilter !== "all" && getRank(member) !== rankFilter) return false;

    return (
      (member.name || "")
        .toLowerCase()
        .includes(keyword) ||
      (member.email || "")
        .toLowerCase()
        .includes(keyword) ||
      (member.phoneNumber || "").includes(keyword) ||
      displayTeamName(member).toLowerCase().includes(keyword) ||
      getRank(member).toLowerCase().includes(keyword)
    );
  });

  // FORMAT DATE

  const formatDate = (timestamp) => {
    if (!timestamp) return "—";

    return timestamp.toDate().toLocaleDateString("en-PH", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const pendingRequestCount = requests.filter(
    (request) => request.status === "pending"
  ).length;

  return (
    <div className="manage-member-page">

      {/* PAGE HEADER */}

      <div className="member-page-header">
        <div>
          <h1 className="page-title">
            Manage Member
          </h1>

          <p className="member-page-description">
            Create and manage Lynlou Skin Essentials
            member accounts.
          </p>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {role === "admin" && user?.uid && <AdminInvitePush key={user.uid} user={user} />}
        <button
          type="button"
          className="add-member-btn request-list-btn"
          onClick={() => setShowRequests(v => !v)}
          aria-expanded={showRequests}
        >
          <ClipboardList size={19} />
          <span>{showRequests ? "Hide Request List" : "Request List"}</span>
          {pendingRequestCount > 0 && (
            <span className="request-list-count">
              {pendingRequestCount > 99
                ? "99+"
                : pendingRequestCount}
            </span>
          )}
        </button>
        <button
          className="add-member-btn"
          onClick={openForm}
          disabled={saving || actionBusy}
        >
          <UserPlus size={19} />
          Add Member
        </button>
        </div>
      </div>

      {/* SUCCESS MESSAGE */}

      {success && (
        <div className="member-success" role="status">
          <CheckCircle2 size={20} />

          <span>{success}</span>

          <button
            onClick={() => setSuccess("")}
            aria-label="Dismiss message"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {promotionError && (
        <div className="member-form-error" role="alert">{promotionError}</div>
      )}

      {showRequests && (
        <div className="member-list-card" style={{ marginBottom: 24 }}>
          <div className="member-list-header"><div><h2>Invite Request List</h2><p>Review requests submitted by existing members.</p></div></div>
          {approvalError && <div className="member-form-error" role="alert">{approvalError}</div>}
          <div className="member-table-wrapper">
            <table className="member-table request-list-table">
              <thead><tr><th>No.</th><th>Full Name</th><th>Email</th><th>Phone</th><th>Team Name</th><th>Date</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {requestsLoading || requestsError || !requests.length ? <tr><td colSpan={8} className="member-empty">{requestsLoading ? "Loading requests..." : requestsError || "No invite requests yet."}</td></tr> : requests.map((request, index) => (
                  <tr key={request.id}>
                    <td>{index + 1}</td><td>{request.fullName}</td><td>{request.email}</td><td>{request.phoneNumber}</td>
                    <td>{request.teamName || members.find(m => m.id === request.inviterId)?.name || request.inviterId}</td>
                    <td>{formatDate(request.createdAt)}</td>
                    <td>
  <span
    className={`member-role-badge invite-status-badge ${request.status}`}
  >
    {inviteStatus(request.status)}
  </span>
</td>
                    <td><button type="button" aria-label={`Invitation actions for ${request.fullName}`} aria-expanded={inviteMenu?.id === request.id} disabled={saving || showForm || actionBusy || promoting} onClick={e => toggleInviteMenu(e, request)} style={{background:"transparent",border:0,padding:8,cursor:"pointer",color:"inherit"}}><MoreVertical size={20}/></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showRequests && role === "admin" && inviteMenu && (() => {
        const request = requests.find(r => r.id === inviteMenu.id);
        if (!request) return null;
        const pending = request.status === "pending" && request.requestType === "adminCreatesAccount";
        const style = {display:"flex",alignItems:"center",gap:8,width:"100%",border:0,background:"transparent",padding:10,cursor:"pointer",color:"#4a2c3a"};
        return createPortal(<div onClick={e => e.stopPropagation()} style={{position:"fixed",left:inviteMenu.left,top:inviteMenu.top,width:180,maxHeight:`calc(100vh - ${inviteMenu.top + 8}px)`,overflowY:"auto",zIndex:10000,background:"white",border:"1px solid #f1d9e4",borderRadius:8,padding:4,boxShadow:"0 8px 24px #0002"}}>
          {pending && <button type="button" style={{...style,color:"#397749"}} onClick={() => approveInvite(request)}><CheckCircle2 size={16}/> Approve</button>}
          {pending && <button type="button" style={{...style,color:"#b91c1c"}} onClick={() => disapproveInvite(request)}><Ban size={16}/> Disapprove</button>}
          <button type="button" style={style} onClick={() => {setInviteMenu(null);setViewInviteId(request.id);}}><Eye size={16}/> View</button>
          <button type="button" style={{...style,color:"#b91c1c"}}
            disabled={saving || showForm || actionBusy || promoting}
            onClick={() => deleteInviteRequest(request)}><Trash2 size={16}/> Delete</button>
        </div>, document.body);
      })()}
      {showRequests && role === "admin" && viewInviteId && createPortal(
        <div className="member-modal-overlay" onClick={() => setViewInviteId(null)}>
          <div className="member-modal" role="dialog" aria-modal="true" aria-labelledby="invite-view-title" onClick={e => e.stopPropagation()} style={{maxHeight:"90vh",overflowY:"auto"}}>
            <div className="member-modal-header"><div className="member-modal-title"><div className="member-modal-icon"><Eye size={23}/></div><div><h2 id="invite-view-title">Invitation Details</h2><p>Review the submitted invitation.</p></div></div><button type="button" autoFocus className="member-close-btn" aria-label="Close details" onClick={() => setViewInviteId(null)}><X size={23}/></button></div>
            {viewedInvite && <div style={{textAlign:"center",margin:"12px 0"}}><InvitePhoto value={viewedInvite.profilePhoto} name={viewedInvite.fullName}/><p>{safeInvitePhoto(viewedInvite.profilePhoto) ? "Submitted profile picture" : "No profile picture attached"}</p></div>}
            {viewedInvite ? <dl style={{display:"grid",gap:12,overflowWrap:"anywhere"}}>{[
              ["Full Name",viewedInvite.fullName],["Email Address",viewedInvite.email],["Phone Number",viewedInvite.phoneNumber],["Team Name",viewedInvite.teamName],["Selected Package",viewedInvite.packageName || "No package recorded"],["Package Price",invitePrice(viewedInvite.packagePrice)],["Date Submitted",formatDate(viewedInvite.createdAt)],["Status",inviteStatus(viewedInvite.status)],["Date Reviewed",formatDate(viewedInvite.approvedAt || viewedInvite.disapprovedAt)]
            ].map(([label,value]) => <div key={label} style={{padding:"10px 12px",border:"1px solid var(--border,#f1d9e4)",borderRadius:8}}><dt style={{fontSize:12,color:"var(--text-secondary,#8b6b79)"}}>{label}</dt><dd style={{margin:0,fontWeight:600}}>{value || "—"}</dd></div>)}</dl> : <p>Request no longer available.</p>}
            <div className="member-modal-footer"><button type="button" className="member-cancel-btn" onClick={() => setViewInviteId(null)}>Close</button></div>
          </div>
        </div>, document.body
      )}
      {/* TOTAL MEMBERS CARD */}

      <div className="member-summary">
        <div className="member-total-card">
          <div className="member-total-icon">
            <Users size={26} />
          </div>

          <div>
            <p>Total Members</p>

            <h2>{members.length}</h2>
          </div>
        </div>
      </div>

      {/* MEMBER LIST */}

      <div className="member-list-card">

        <div className="member-list-header">
          <div>
            <h2>Member List</h2>

            <p>
              View all registered member accounts.
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <select
              aria-label="Filter members by team ownership"
              value={memberFilter}
              onChange={e => setMemberFilter(e.target.value)}
              style={{ padding: "10px 12px", border: "1px solid var(--border, #f1d9e4)", borderRadius: 8, background: "var(--surface, #fff)", color: "var(--text-primary, #4a2c3a)", font: "inherit", maxWidth: "100%" }}
            >
              <option value="all">All Members ({members.length})</option>
              <option value="leaders">Team Leaders ({requestsLoading || requestsError ? "—" : teamLeaderCount})</option>
            </select>
            <select
              aria-label="Filter members by rank"
              value={rankFilter}
              onChange={e => { setRankFilter(e.target.value); setActionMenu(null); }}
              style={{ padding: "10px 12px", border: "1px solid var(--border, #f1d9e4)", borderRadius: 8, background: "var(--surface, #fff)", color: "var(--text-primary, #4a2c3a)", font: "inherit", maxWidth: "100%" }}
            >
              <option value="all">All Ranks</option>
              {RANKS.map(rank => (
                <option key={rank} value={rank}>{rank}</option>
              ))}
            </select>
          <div className="member-search">
            <Search size={18} />

            <input
              type="text"
              placeholder="Search name, email, phone, team or rank..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          </div>
        </div>

        {/* MEMBER TABLE */}

        <div className="member-table-wrapper">
          <table className="member-table member-list-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Full Name</th>
                <th>Email Address</th>
                <th>Phone Number</th>
                <th>Role</th>
                <th>Rank</th>
                <th>Team Name</th>
                <th>Team Members</th>
                <th>Date Registered</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {loading || filterLoading ? (
                <tr>
                  <td
                    colSpan="11"
                    className="member-empty"
                  >
                    Loading members...
                  </td>
                </tr>
              ) : listError || filterError ? (
                <tr>
                  <td
                    colSpan="11"
                    className="member-empty"
                  >
                    {listError || filterError}
                  </td>
                </tr>
              ) : filteredMembers.length > 0 ? (
                filteredMembers.map((member, index) => (
                  <tr key={member.id}>
                    <td>{index + 1}</td>

                    <td>{member.name || "—"}</td>

                    <td>{member.email}</td>
                    <td>{member.phoneNumber || "—"}</td>

                    <td>
                      <span className="member-role-badge">
                        Member
                      </span>
                    </td>

                    <td>
                      <span className="member-role-badge">{getRank(member)}</span>
                    </td>
                    <td>{displayTeamName(member)}</td>
                    <td>{requestsLoading || requestsError ? "—" : (teamCounts.get(member.id) || 0)}</td>
                    <td>
                      {formatDate(member.createdAt)}
                    </td>
                    <td><span className="member-role-badge" style={{color: member.blocked ? "#b91c1c" : "#397749"}}>{member.blocked ? "Blocked" : "Active"}</span></td>
                    <td>
                      <button type="button" aria-label={`Actions for ${member.name}`} aria-expanded={actionMenu?.id === member.id} disabled={saving || promoting || actionBusy} onClick={e => toggleActions(e, member)} style={{background:"transparent",border:0,padding:8,cursor:"pointer",color:"inherit"}}><MoreVertical size={20}/></button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan="11"
                    className="member-empty"
                  >
                    {search.trim() || rankFilter !== "all"
                      ? "No matching members found."
                      : memberFilter === "leaders"
                        ? "No members hold an approved team yet."
                        : "No members registered yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="member-list-footer">
          Showing {loading || listError || filterLoading || filterError ? "—" : filteredMembers.length} of{" "}
          {memberFilter === "leaders" ? (requestsLoading || requestsError ? "—" : teamLeaderCount) : members.length} {memberFilter === "leaders" ? "team leaders" : "members"}
        </div>
      </div>

      {memberActionError && !editMember && <div className="member-form-error" role="alert">{memberActionError}</div>}
      {role === "admin" && actionMenu && (() => {
        const member = filteredMembers.find(m => m.id === actionMenu.id);
        if (!member) return null;
        const style = {display:"flex", alignItems:"center", gap:8, width:"100%", border:0, background:"transparent", padding:10, cursor:"pointer", color:"#4a2c3a"};
        return createPortal(<div onClick={e => e.stopPropagation()} style={{position:"fixed",left:actionMenu.left,top:actionMenu.top,width:210,maxHeight:`calc(100vh - ${actionMenu.top + 8}px)`,overflowY:"auto",zIndex:10000,background:"white",border:"1px solid #f1d9e4",borderRadius:8,padding:4,boxShadow:"0 8px 24px #0002"}}>
          <button type="button" style={style} onClick={() => {setActionMenu(null);setViewProfileId(member.id);}}><Eye size={16}/> View Profile</button>
          {!requestsLoading && !requestsError && teamCounts.has(member.id) && (
            <button type="button" style={style} onClick={() => {
              setActionMenu(null);
              setTeamSearch("");
              setViewTeamId(member.id);
            }}><Users size={16}/> View Team Members</button>
          )}
          <button type="button" style={style} disabled={!nextRank(member) || member.blocked || actionBusy} onClick={() => {setActionMenu(null); handlePromote(member);}}><ArrowUpCircle size={16}/> {nextRank(member) ? "Promote" : "Highest Rank"}</button>
          <button type="button" style={style} disabled={actionBusy || saving || promoting} onClick={() => openEdit(member)}><Pencil size={16}/> Edit</button>
          <button type="button" style={style} disabled={actionBusy || saving || promoting} onClick={() => openReward(member)}><Gift size={16}/> Add Reward</button>
          <button type="button" style={style} onClick={() => changeMember(member,member.blocked ? "unblock" : "block")}>{member.blocked ? <Unlock size={16}/> : <Ban size={16}/>} {member.blocked ? "Unblock" : "Block"}</button>
          <button type="button" style={{...style,color:"#b91c1c"}} onClick={() => changeMember(member,"delete")}><Trash2 size={16}/> Delete</button>
        </div>, document.body);
      })()}
      {/* VIEW MEMBER PROFILE - READ ONLY */}
      {viewProfileId && role === "admin" && createPortal(
        <div className="member-modal-overlay" onClick={() => setViewProfileId(null)}>
          <div className="member-modal" role="dialog" aria-modal="true" aria-labelledby="view-profile-title"
            onClick={e => e.stopPropagation()} style={{maxHeight:"90vh",overflowY:"auto",boxSizing:"border-box"}}>
            <div className="member-modal-header">
              <div className="member-modal-title">
                <div className="member-modal-icon"><Eye size={23}/></div>
                <div><h2 id="view-profile-title">Member Profile</h2><p>View registered member information.</p></div>
              </div>
              <button type="button" autoFocus className="member-close-btn" aria-label="Close profile" onClick={() => setViewProfileId(null)}><X size={23}/></button>
            </div>
            {loading || listError ? <p role="status">{listError || "Loading profile..."}</p> : !viewedProfile ? <p>This member is no longer registered.</p> : <>
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:10,padding:20,border:"1px solid #e8d3a2",borderRadius:12,background:"#fff8eb",textAlign:"center",overflowWrap:"anywhere"}}>
                <div style={{width:112,height:112,position:"relative",overflow:"hidden",borderRadius:"50%",border:"2px solid #c49a43",background:"#f5e5bd",display:"grid",placeItems:"center",color:"#805322",fontSize:40,fontWeight:600,flexShrink:0}}>
                  <span aria-hidden="true">{(viewedProfile.name || "M").trim().charAt(0).toUpperCase() || "M"}</span>
                  {typeof viewedProfile.profilePhoto === "string" && viewedProfile.profilePhoto.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(viewedProfile.profilePhoto) &&
                    <img key={viewedProfile.profilePhoto} src={viewedProfile.profilePhoto} alt="Member profile photo" onError={e => {e.currentTarget.style.display="none";}} style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"cover"}}/>}
                </div>
                <h3 style={{margin:0,color:"#432a22"}}>{viewedProfile.name || "Member"}</h3>
                <span className="member-role-badge">{getRank(viewedProfile)}</span>
              </div>
              <dl style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,180px),1fr))",gap:10,margin:"16px 0",overflowWrap:"anywhere"}}>
                {[
                  ["Member ID", typeof viewedProfile.memberNumber === "string" && /^[0-9]+$/.test(viewedProfile.memberNumber) ? viewedProfile.memberNumber.padStart(5, "0") : "—"],
                  ["Full Name",viewedProfile.name],
                  ["Email Address",viewedProfile.email],
                  ["Phone Number",viewedProfile.phoneNumber],
                  ["Role","Member"],
                  ["Rank",getRank(viewedProfile)],
                  ["Team Name",displayTeamName(viewedProfile)],
                  ["Team Members",requestsLoading || requestsError ? "Unavailable" : String(teamCounts.get(viewedProfile.id) || 0)],
                  ["Date Registered",formatDate(viewedProfile.createdAt)],
                  ["Account Status",viewedProfile.blocked ? "Blocked" : "Active"]
                ].map(([label,value]) => <div key={label} style={{padding:"10px 12px",border:"1px solid var(--border,#f1d9e4)",borderRadius:8,minWidth:0}}>
                  <dt style={{fontSize:12,color:"var(--text-secondary,#8b6b79)"}}>{label}</dt>
                  <dd style={{margin:"4px 0 0",fontWeight:600,color:label==="Account Status"?(viewedProfile.blocked?"#b91c1c":"#397749"):"inherit"}}>{value || "—"}</dd>
                </div>)}
              </dl>
            </>}
            <div className="member-modal-footer"><button type="button" className="member-cancel-btn" onClick={() => setViewProfileId(null)}>Close</button></div>
          </div>
        </div>, document.body
      )}
      {editMember && role === "admin" && <div className="member-modal-overlay" onClick={closeEdit}><div className="member-modal" role="dialog" aria-modal="true" aria-labelledby="edit-member-title" onClick={e => e.stopPropagation()}>
        <div className="member-modal-header"><h2 id="edit-member-title">Edit Member</h2><button type="button" className="member-close-btn" disabled={actionBusy} onClick={closeEdit} aria-label="Close"><X size={23}/></button></div>
        <form onSubmit={saveEdit}>
          {memberActionError && <div className="member-form-error" role="alert">{memberActionError}</div>}
          <div className="member-form-group" style={{textAlign:"center",margin:"0 0 18px",padding:12,border:"1px solid #e8d3a2",borderRadius:12}}>
            <InvitePhoto value={editPhoto || editMember.profilePhoto} name={editForm.name}/>
            <label htmlFor="edit-member-photo" style={{display:"block",margin:"12px 0 6px"}}>Profile Picture (Optional)</label>
            <input id="edit-member-photo" type="file" accept="image/jpeg,image/png,image/webp"
              onChange={handleEditPhoto} disabled={actionBusy || editPhotoBusy}
              style={{width:"100%",maxWidth:"100%",boxSizing:"border-box"}}/>
            <p style={{fontSize:12,margin:"8px 0",color:"var(--text-secondary)"}}>JPG, PNG or WebP. Automatically compressed before saving.</p>
            {editPhotoBusy && <p role="status" style={{fontSize:12}}>Compressing picture...</p>}
            {editPhotoError && <p role="alert" style={{fontSize:12,color:"#b80961"}}>{editPhotoError}</p>}
            {(editPhoto || editPhotoBusy || editPhotoError) && (
              <button type="button" disabled={actionBusy} onClick={resetEditPhoto}
                style={{padding:"8px 12px",border:"1px solid #c49a43",borderRadius:8,background:"#fff",color:"#b80961",fontSize:12,cursor:"pointer"}}>
                Cancel replacement
              </button>
            )}
          </div>
          <div className="member-form-group"><label>Full Name</label><input required maxLength={150} value={editForm.name} disabled={actionBusy} onChange={e => setEditForm(p => ({...p,name:e.target.value}))}/></div>
          <div className="member-form-group"><label>Phone Number</label><input required type="tel" maxLength={13} value={editForm.phoneNumber} disabled={actionBusy} onChange={e => setEditForm(p => ({...p,phoneNumber:e.target.value}))}/></div>
          <div className="member-modal-footer"><button type="button" className="member-cancel-btn" disabled={actionBusy} onClick={closeEdit}>Cancel</button><button type="submit" className="member-save-btn" disabled={actionBusy || editPhotoBusy || !!editPhotoError}>{actionBusy ? "Saving..." : "Save Changes"}</button></div>
        </form>
      </div></div>}
      {rewardMember && role === "admin" && createPortal(
        <div className="member-modal-overlay" onClick={closeReward}>
          <div className="member-modal" role="dialog" aria-modal="true" aria-labelledby="add-reward-title" onClick={e => e.stopPropagation()} style={{maxHeight:"90vh",overflowY:"auto"}}>
            <div className="member-modal-header">
              <div className="member-modal-title"><div className="member-modal-icon"><Gift size={23}/></div><div><h2 id="add-reward-title">Add Reward</h2><p>Assign a reward to the selected member.</p></div></div>
              <button type="button" className="member-close-btn" disabled={actionBusy} onClick={closeReward} aria-label="Close"><X size={23}/></button>
            </div>
            <form onSubmit={saveReward}>
              {rewardError && <div className="member-form-error" role="alert">{rewardError}</div>}
              <div className="member-role-info"><Users size={18}/><p>Recipient: <strong>{rewardMember.name}</strong><br/>{rewardMember.email || ""}</p></div>
              <div className="member-form-group"><label htmlFor="reward-name">Reward Name <span>*</span></label><input id="reward-name" autoFocus required maxLength={150} value={rewardForm.rewardName} disabled={actionBusy} placeholder="Enter reward name" onChange={e => {setRewardForm(p => ({...p,rewardName:e.target.value}));setRewardError("");}}/></div>
              <div className="member-form-group"><label htmlFor="reward-details">Reward Details <span>*</span></label><textarea id="reward-details" required rows={5} maxLength={2000} value={rewardForm.rewardDetails} disabled={actionBusy} placeholder="Enter reward details" onChange={e => {setRewardForm(p => ({...p,rewardDetails:e.target.value}));setRewardError("");}} style={{width:"100%",boxSizing:"border-box",padding:12,border:"1px solid var(--border, #f1d9e4)",borderRadius:8,font:"inherit",resize:"vertical",color:"var(--text-primary, #4a2c3a)"}}/></div>
              <div className="member-modal-footer"><button type="button" className="member-cancel-btn" disabled={actionBusy} onClick={closeReward}>Cancel</button><button type="submit" className="member-save-btn" disabled={actionBusy}><Gift size={17}/>{actionBusy ? "Saving..." : "Save Reward"}</button></div>
            </form>
          </div>
        </div>, document.body
      )}
      {/* VIEW TEAM MEMBERS - READ ONLY */}
      {viewTeamId && role === "admin" && createPortal(
        <div className="member-modal-overlay" onClick={() => setViewTeamId(null)}>
          <div className="member-modal" role="dialog" aria-modal="true" aria-labelledby="view-team-title"
            onClick={e => e.stopPropagation()}
            style={{ width: "min(1000px, 94vw)", maxWidth: "1000px", maxHeight: "90vh", overflowY: "auto" }}>
            <div className="member-modal-header">
              <div className="member-modal-title">
                <div className="member-modal-icon"><Users size={23}/></div>
                <div>
                  <h2 id="view-team-title">{viewedLeader ? `Team ${viewedLeader.name || "Member"}` : "Team Members"}</h2>
                  <p>{loading || requestsLoading || listError || requestsError ? "Team member list" : `${viewedTeam.length} direct registered members`}</p>
                </div>
              </div>
              <button type="button" className="member-close-btn" autoFocus onClick={() => setViewTeamId(null)} aria-label="Close team list"><X size={23}/></button>
            </div>
            {viewedLeader && <div className="member-role-info"><Users size={18}/><p>{!requestsLoading && !requestsError && directLeaderIds.has(viewedLeader.id) ? "Team Leader" : "Team Member"}: <strong>{viewedLeader.name}</strong> · {getRank(viewedLeader)}</p></div>}
            <div className="member-search" style={{ margin: "16px 0", width: "100%" }}>
              <Search size={18}/>
              <input type="search" aria-label="Search team members" placeholder="Search team members..." value={teamSearch} onChange={e => setTeamSearch(e.target.value)}/>
            </div>
            <div className="member-table-wrapper">
              <table className="member-table" style={{ minWidth: 760 }}>
                <thead><tr><th>No.</th><th>Full Name</th><th>Email Address</th><th>Phone Number</th><th>Rank</th><th>Date Registered</th><th>Status</th></tr></thead>
                <tbody>
                  {loading || requestsLoading || listError || requestsError || !viewedLeader || !visibleTeam.length ? (
                    <tr><td colSpan={7} className="member-empty">{loading || requestsLoading ? "Loading team members..." : listError || requestsError || (!viewedLeader ? "This team member is no longer registered." : teamSearch.trim() ? "No matching team members found." : "No registered team members yet.")}</td></tr>
                  ) : visibleTeam.map((member, index) => (
                    <tr key={member.id}>
                      <td>{index + 1}</td>
                      <td>{member.name || "—"}</td>
                      <td>{member.email || "—"}</td>
                      <td>{member.phoneNumber || "—"}</td>
                      <td><span className="member-role-badge">{getRank(member)}</span></td>
                      <td>{formatDate(member.createdAt)}</td>
                      <td><span className="member-role-badge" style={{ color: member.blocked ? "#b91c1c" : "#397749" }}>{member.blocked ? "Blocked" : "Active"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="member-list-footer">Showing {loading || requestsLoading || listError || requestsError ? "—" : visibleTeam.length} of {loading || requestsLoading || listError || requestsError ? "—" : viewedTeam.length} team members</div>
            <div className="member-modal-footer"><button type="button" className="member-cancel-btn" onClick={() => setViewTeamId(null)}>Close</button></div>
          </div>
        </div>, document.body
      )}
      {/* ADD MEMBER MODAL */}

      {showForm && (
        <div
          className="member-modal-overlay"
          onClick={closeForm}
        >
          <div
            className="member-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-member-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="member-modal-header">
              <div className="member-modal-title">
                <div className="member-modal-icon">
                  <UserPlus size={23} />
                </div>

                <div>
                  <h2 id="add-member-title">
                     {selectedInvite ? "Approve Invite Member" : "Add New Member"}
                  </h2>

                  <p>{selectedInvite ? "Review the invitation and approve the new member account." : "Create a new member account."}</p>
                </div>
              </div>

              <button
                className="member-close-btn"
                onClick={closeForm}
                disabled={saving}
                aria-label="Close form"
              >
                <X size={23} />
              </button>
            </div>

            <form onSubmit={handleAddMember}>

              {error && (
                <div className="member-form-error" role="alert">
                  {error}
                </div>
              )}

              {selectedInvite && <div style={{textAlign:"center",margin:"0 0 18px",padding:12,border:"1px solid #e8d3a2",borderRadius:12}}><InvitePhoto value={selectedInvite.profilePhoto} name={selectedInvite.fullName}/><p>{safeInvitePhoto(selectedInvite.profilePhoto) ? "Submitted profile picture" : "No profile picture attached"}</p></div>}
              {!selectedInvite && (
                <div className="member-form-group" style={{textAlign:"center",margin:"0 0 18px",padding:12,border:"1px solid #e8d3a2",borderRadius:12}}>
                  <InvitePhoto value={form.profilePhoto} name={form.fullName}/>
                  <label htmlFor="new-member-photo" style={{display:"block",margin:"12px 0 6px"}}>
                    Profile Picture (Optional)
                  </label>
                  <input id="new-member-photo" type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleMemberPhoto}
                    disabled={saving || photoBusy}
                    style={{width:"100%",boxSizing:"border-box",maxWidth:"100%"}}/>
                  <p style={{fontSize:12,margin:"8px 0",color:"var(--text-secondary)"}}>
                    JPG, PNG or WebP. Automatically compressed before saving.
                  </p>
                  {photoBusy && <p role="status" style={{fontSize:12}}>Compressing picture...</p>}
                  {photoError && <p role="alert" style={{fontSize:12,color:"#b80961"}}>{photoError}</p>}
                  {(form.profilePhoto || photoError || photoBusy) && (
                    <button type="button" onClick={removeMemberPhoto} disabled={saving}
                      style={{padding:"8px 12px",border:"1px solid #c49a43",borderRadius:8,background:"#fff",color:"#b80961",fontSize:12,cursor:"pointer"}}>
                      {photoBusy ? "Cancel upload" : "Remove picture"}
                    </button>
                  )}
                </div>
              )}
              {/* EMAIL ADDRESS */}

              <div className="member-form-group">
                <label htmlFor="member-email">
                  Email Address <span>*</span>
                </label>

                <input
                  id="member-email"
                  type="email"
                  name="email"
                  placeholder="Enter email address"
                  value={form.email}
                  readOnly={!!selectedInvite}
                  onChange={handleChange}
                  autoComplete="off"
                  disabled={saving}
                  required
                />
              </div>

              {/* FULL NAME */}

              <div className="member-form-group">
                <label htmlFor="member-name">
                  Full Name <span>*</span>
                </label>

                <input
                  id="member-name"
                  type="text"
                  name="fullName"
                  placeholder="Enter full name"
                  value={form.fullName}
                  readOnly={!!selectedInvite}
                  onChange={handleChange}
                  disabled={saving}
                  required
                />
              </div>

              {/* PHONE NUMBER */}

              <div className="member-form-group">
                <label htmlFor="member-phone">
                  Phone Number <span>*</span>
                </label>

                <input
                  id="member-phone"
                  type="tel"
                  name="phoneNumber"
                  placeholder="09XXXXXXXXX"
                  value={form.phoneNumber}
                  readOnly={!!selectedInvite}
                  onChange={handleChange}
                  autoComplete="tel"
                  maxLength={13}
                  disabled={saving}
                  required
                />

                <small className="member-input-hint">
                  Use 09XXXXXXXXX or +639XXXXXXXXX.
                </small>
              </div>

              {!selectedInvite && (
                <>
                  <div className="member-form-group">
                    <label htmlFor="member-package">
                      Registration Package <span>*</span>
                    </label>
                    <select
                      id="member-package"
                      name="packageId"
                      value={selectedPackage ? form.packageId : ""}
                      onChange={handleChange}
                      disabled={saving || packagesLoading || !!packagesError || !packages.length}
                      required
                      aria-describedby="member-package-status"
                    >
                      <option value="" disabled>
                        {packagesLoading
                          ? "Loading packages..."
                          : packagesError
                            ? "Packages unavailable"
                            : packages.length
                              ? "Choose a package"
                              : "No packages available"}
                      </option>
                      {packages.map(item => (
                        <option key={item.id} value={item.id}>
                          {item.packageName} — {invitePrice(item.price)}
                        </option>
                      ))}
                    </select>
                    <div id="member-package-status">
                      {packagesError && <p role="alert">{packagesError}</p>}
                      {!packagesLoading && !packagesError && !packages.length && (
                        <p role="alert">Create a package before adding a member.</p>
                      )}
                    </div>
                  </div>
                  {selectedPackage && (
                    <div className="member-role-info member-package-summary" aria-live="polite">
                      <strong>{selectedPackage.packageName} — {invitePrice(selectedPackage.price)}</strong>
                      {selectedPackage.details && <p>{selectedPackage.details}</p>}
                      <p>Included products</p>
                      {!memberPackagePreviewMatches ? (
                        <p>Loading package products...</p>
                      ) : memberPackagePreview.error ? (
                        <p role="alert">{memberPackagePreview.error}</p>
                      ) : (
                        <ul>
                          {memberPackagePreview.lines.map((line, index) => (
                            <li key={line.productId}>
                              {memberPackagePreview.names[index]} × {line.quantity}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p>These package quantities will count toward rank progress.</p>
                    </div>
                  )}
                </>
              )}

              {selectedInvite && <div className="member-form-group"><label>Team Name</label><input readOnly value={selectedInvite.teamName || ""} /></div>}
              {selectedInvite && <div className="member-form-group"><label>Selected Package</label><input readOnly value={selectedInvite.packageName || "No package recorded"}/><label style={{marginTop:12}}>Package Price</label><input readOnly value={invitePrice(selectedInvite.packagePrice)}/></div>}
              {selectedInvite?.packageId && <div className="member-role-info" style={{display:"block"}}>
                <strong>Package rank progress credit</strong>
                {packagePreview?.invite !== selectedInvite ? <p>Loading included products...</p> : packagePreview.error ? <p role="alert">{packagePreview.error}</p> : <ul>{packagePreview.lines.map((line, index) => <li key={line.productId}>{packagePreview.names[index]} × {line.quantity}</li>)}</ul>}
                <p>These quantities will count toward the new member's rank, not the inviter's. No sale is created.</p>
              </div>}
              <div className="member-role-info">
                <p>A default temporary password will be assigned automatically. Ask the member to reset it immediately.</p>
              </div>

              {/* ACCOUNT ROLE INFO */}

              <div className="member-role-info">
                <Users size={18} />

                <p>
                  This account will automatically be
                  assigned the <strong>Member</strong> role and
                  starting rank of <strong>Reseller</strong>.
                </p>
              </div>

              {/* FORM BUTTONS */}

              <div className="member-modal-footer">
                <button
                  type="button"
                  className="member-cancel-btn"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="member-save-btn"
                  disabled={saving ||
                    (!selectedInvite && (
                      photoBusy || !!photoError ||
                      packagesLoading ||
                      !!packagesError ||
                      !selectedPackage ||
                      !memberPackagePreviewReady
                    )) ||
                    !!(selectedInvite?.packageId && (packagePreview?.invite !== selectedInvite || !packagePreview.lines))}
                >
                  <UserPlus size={17} />

                  {saving
                    ? "Creating Account..."
                    : selectedInvite ? "Approve & Create Member" : "Create Member"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}