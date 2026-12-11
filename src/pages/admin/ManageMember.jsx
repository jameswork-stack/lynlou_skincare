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
  setDoc,
  getDocFromServer,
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
  EyeOff,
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

const RANKS = ["No Rank", "Reseller", "Dealer Tier 2", "Dealer Tier 1", "Distributor"];
const getRank = (member) => member.rank ?? "No Rank";
const nextRank = (member) => {
  const index = RANKS.indexOf(getRank(member));
  return index >= 0 ? RANKS[index + 1] : undefined;
};

const initialForm = {
  fullName: "",
  email: "",
  phoneNumber: "",
  password: "",
  confirmPassword: "",
};

export default function ManageMember() {
  const { role, user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [showRequests, setShowRequests] = useState(false);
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
  const approveInvite = (request) => {
    if (role !== "admin" || savingRef.current || request.status !== "pending") return;
    if (request.requestType !== "adminCreatesAccount") {
      setApprovalError("This is an old invitation with a pre-created Auth account. Resolve it using the previous approval workflow before migrating.");
      return;
    }
    setSelectedInvite(request);
    setForm({ ...initialForm, fullName: request.fullName, email: request.email, phoneNumber: request.phoneNumber });
    setError(""); setApprovalError(""); setSuccess("");
    setShowPassword(false); setShowConfirmPassword(false); setShowForm(true);
  };
  const [promoting, setPromoting] = useState(false);
  const promotionRef = useRef(false);
  const [promotionError, setPromotionError] = useState("");

  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [search, setSearch] = useState("");
  const [memberFilter, setMemberFilter] = useState("all");
  const [rankFilter, setRankFilter] = useState("all");
  const [actionMenu, setActionMenu] = useState(null);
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
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 290))
    });
  };

  const changeMember = async (member, action, changes = {}) => {
    if (role !== "admin" || !user?.uid || actionLock.current || savingRef.current || promotionRef.current || member.id === user.uid) return false;
    setActionMenu(null);
    if (action === "delete" && !window.confirm(`Delete ${member.name}'s app profile? Their order history will remain. Delete the Authentication account separately in Firebase Console.`)) return false;
    if (action === "block" && !window.confirm(`Block ${member.name} from using the app?`)) return false;
    actionLock.current = true; setActionBusy(true); setMemberActionError(""); setSuccess("");
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db, "users", member.id);
        const snap = await tx.get(ref);
        if (!snap.exists() || snap.data().role !== "member") throw new Error("MEMBER_CHANGED");
        const current = snap.data();
        if (action === "delete") tx.delete(ref);
        else if (action === "edit") {
          if (current.name !== member.name || current.phoneNumber !== member.phoneNumber) throw new Error("MEMBER_CHANGED");
          tx.update(ref, { ...changes, updatedAt: serverTimestamp() });
        } else {
          if (!!current.blocked !== !!member.blocked) throw new Error("MEMBER_CHANGED");
          tx.update(ref, { blocked: action === "block", updatedAt: serverTimestamp() });
        }
      });
      setSuccess(action === "delete" ? `${member.name}: app profile deleted. Remove their Auth account in Firebase Console.` : action === "edit" ? "Member information updated." : `${member.name} was ${action === "block" ? "blocked" : "unblocked"}.`);
      return true;
    } catch (err) {
      console.error("Member action failed:", err);
      setMemberActionError(err.message === "MEMBER_CHANGED" ? "Member changed. Refresh and try again." : "Unable to save changes. Check your connection and Firestore rules.");
      return false;
    } finally { actionLock.current = false; setActionBusy(false); }
  };

  const saveEdit = async e => {
    e.preventDefault();
    if (!editMember) return;
    const name = editForm.name.trim(), phoneNumber = editForm.phoneNumber.trim();
    if (!name || name.length > 150 || !/^(09[0-9]{9}|\+639[0-9]{9})$/.test(phoneNumber)) {
      setMemberActionError("Enter a valid full name and Philippine mobile number."); return;
    }
    if (await changeMember(editMember, "edit", { name, phoneNumber })) setEditMember(null);
  };

  const [showPassword, setShowPassword] = useState(false);

  const [showConfirmPassword, setShowConfirmPassword] =
    useState(false);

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
    setSelectedInvite(null);
    setForm(initialForm);
    setError("");
    setSuccess("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowForm(true);
  };

  // CLOSE ADD MEMBER FORM

  const closeForm = () => {
    if (savingRef.current) return;

    setShowForm(false);
    setSelectedInvite(null);
    setForm(initialForm);
    setError("");
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  // CREATE MEMBER ACCOUNT

  const handleAddMember = async (e) => {
    e.preventDefault();

    if (savingRef.current) return;

    setError("");
    setSuccess("");

    if (role !== "admin") {
      setError("Only administrators can add members.");
      return;
    }

    const fullName = form.fullName.trim();
    const email = form.email.trim().toLowerCase();
    const phoneNumber = form.phoneNumber.trim();
    const password = form.password;
    const confirmPassword = form.confirmPassword;

    // VALIDATION

    if (
      !fullName ||
      !email ||
      !phoneNumber ||
      !password ||
      !confirmPassword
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

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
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
        rank: "No Rank",
        createdAt: serverTimestamp(),
      };
      if (selectedInvite) {
        const inviteRef = doc(db, "memberInvites", selectedInvite.id);
        await runTransaction(db, async transaction => {
          const invite = await transaction.get(inviteRef);
          const existing = await transaction.get(profileRef);
          if (!invite.exists() || invite.data().status !== "pending" || invite.data().requestType !== "adminCreatesAccount" || existing.exists()) throw new Error("REQUEST_CHANGED");
          const data = invite.data();
          if (data.email !== email || data.fullName !== fullName || data.phoneNumber !== phoneNumber) throw new Error("REQUEST_CHANGED");
          transaction.set(profileRef, { ...newProfile, inviterId: data.inviterId, teamName: data.teamName, inviteRequestId: invite.id });
          transaction.update(inviteRef, { status: "approved", approvedAt: serverTimestamp(), approvedBy: user.uid, memberUid: newUser.uid });
        });
      } else {
        await setDoc(profileRef, newProfile);
      }

      profileSaved = true;
      setSelectedInvite(null);

      // RESET FORM

      setForm(initialForm);
      setShowForm(false);
      setShowPassword(false);
      setShowConfirmPassword(false);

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
          setShowPassword(false);
          setShowConfirmPassword(false);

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

      switch (err.code) {
        case "auth/email-already-in-use":
          setError("This email is already registered.");
          break;

        case "auth/invalid-email":
          setError("Invalid email address.");
          break;

        case "auth/weak-password":
          setError("Please use a stronger password.");
          break;

        case "auth/password-does-not-meet-requirements":
          setError(
            "Password does not meet the required password policy."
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
  const teamCounts = new Map();
  inviterByMember.forEach(inviterId => {
    teamCounts.set(inviterId, (teamCounts.get(inviterId) || 0) + 1);
  });
  const teamLeaderCount = teamCounts.size;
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
    if (memberFilter === "leaders" && !teamCounts.has(member.id)) return false;
    if (rankFilter !== "all" && getRank(member) !== rankFilter) return false;

    return (
      (member.name || "")
        .toLowerCase()
        .includes(keyword) ||
      (member.email || "")
        .toLowerCase()
        .includes(keyword) ||
      (member.phoneNumber || "").includes(keyword) ||
      (member.teamName || "").toLowerCase().includes(keyword) ||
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
        <button type="button" className="add-member-btn" onClick={() => setShowRequests(v => !v)} aria-expanded={showRequests}>
          <ClipboardList size={19} /> {showRequests ? "Hide Request List" : "Request List"} ({requests.filter(r => r.status === "pending").length})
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
            <table className="member-table" style={{ minWidth: 850 }}>
              <thead><tr><th>Full Name</th><th>Email</th><th>Phone</th><th>Team Name</th><th>Date</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {requestsLoading || requestsError || !requests.length ? <tr><td colSpan={7} className="member-empty">{requestsLoading ? "Loading requests..." : requestsError || "No invite requests yet."}</td></tr> : requests.map(request => (
                  <tr key={request.id}>
                    <td>{request.fullName}</td><td>{request.email}</td><td>{request.phoneNumber}</td>
                    <td>{request.teamName || members.find(m => m.id === request.inviterId)?.name || request.inviterId}</td>
                    <td>{formatDate(request.createdAt)}</td>
                    <td><span className="member-role-badge">{request.status === "draft" ? "Not submitted" : request.status === "approved" ? "Approved" : "Pending"}</span></td>
                    <td>{request.status === "pending" ? <button type="button" className="add-member-btn" disabled={saving || showForm} onClick={() => approveInvite(request)}><CheckCircle2 size={16}/>Approve</button> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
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
          <table className="member-table">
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

                    <td>
                      <div className="member-name-cell">
                        <div className="member-avatar">
                          {(member.name || "M")
                            .charAt(0)
                            .toUpperCase()}
                        </div>

                        <span>{member.name}</span>
                      </div>
                    </td>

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
                    <td>{member.teamName || "—"}</td>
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
      {actionMenu && (() => {
        const member = filteredMembers.find(m => m.id === actionMenu.id);
        if (!member) return null;
        const style = {display:"flex", alignItems:"center", gap:8, width:"100%", border:0, background:"transparent", padding:10, cursor:"pointer", color:"#4a2c3a"};
        return createPortal(<div onClick={e => e.stopPropagation()} style={{position:"fixed",left:actionMenu.left,top:actionMenu.top,width:210,maxHeight:`calc(100vh - ${actionMenu.top + 8}px)`,overflowY:"auto",zIndex:10000,background:"white",border:"1px solid #f1d9e4",borderRadius:8,padding:4,boxShadow:"0 8px 24px #0002"}}>
          {!requestsLoading && !requestsError && teamCounts.has(member.id) && (
            <button type="button" style={style} onClick={() => {
              setActionMenu(null);
              setTeamSearch("");
              setViewTeamId(member.id);
            }}><Users size={16}/> View Team Members</button>
          )}
          <button type="button" style={style} disabled={!nextRank(member) || member.blocked || actionBusy} onClick={() => {setActionMenu(null); handlePromote(member);}}><ArrowUpCircle size={16}/> {nextRank(member) ? "Promote" : "Highest Rank"}</button>
          <button type="button" style={style} onClick={() => {setActionMenu(null);setMemberActionError("");setEditMember(member);setEditForm({name:member.name || "",phoneNumber:member.phoneNumber || ""});}}><Pencil size={16}/> Edit</button>
          <button type="button" style={style} disabled={actionBusy || saving || promoting} onClick={() => openReward(member)}><Gift size={16}/> Add Reward</button>
          <button type="button" style={style} onClick={() => changeMember(member,member.blocked ? "unblock" : "block")}>{member.blocked ? <Unlock size={16}/> : <Ban size={16}/>} {member.blocked ? "Unblock" : "Block"}</button>
          <button type="button" style={{...style,color:"#b91c1c"}} onClick={() => changeMember(member,"delete")}><Trash2 size={16}/> Delete</button>
        </div>, document.body);
      })()}
      {editMember && <div className="member-modal-overlay" onClick={() => !actionBusy && setEditMember(null)}><div className="member-modal" role="dialog" aria-modal="true" aria-labelledby="edit-member-title" onClick={e => e.stopPropagation()}>
        <div className="member-modal-header"><h2 id="edit-member-title">Edit Member</h2><button type="button" className="member-close-btn" disabled={actionBusy} onClick={() => setEditMember(null)} aria-label="Close"><X size={23}/></button></div>
        <form onSubmit={saveEdit}>
          {memberActionError && <div className="member-form-error" role="alert">{memberActionError}</div>}
          <div className="member-form-group"><label>Full Name</label><input required maxLength={150} value={editForm.name} disabled={actionBusy} onChange={e => setEditForm(p => ({...p,name:e.target.value}))}/></div>
          <div className="member-form-group"><label>Phone Number</label><input required type="tel" maxLength={13} value={editForm.phoneNumber} disabled={actionBusy} onChange={e => setEditForm(p => ({...p,phoneNumber:e.target.value}))}/></div>
          <div className="member-modal-footer"><button type="button" className="member-cancel-btn" disabled={actionBusy} onClick={() => setEditMember(null)}>Cancel</button><button type="submit" className="member-save-btn" disabled={actionBusy}>{actionBusy ? "Saving..." : "Save Changes"}</button></div>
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
            {viewedLeader && <div className="member-role-info"><Users size={18}/><p>Team Leader: <strong>{viewedLeader.name}</strong> · {getRank(viewedLeader)}</p></div>}
            <div className="member-search" style={{ margin: "16px 0", width: "100%" }}>
              <Search size={18}/>
              <input type="search" aria-label="Search team members" placeholder="Search team members..." value={teamSearch} onChange={e => setTeamSearch(e.target.value)}/>
            </div>
            <div className="member-table-wrapper">
              <table className="member-table" style={{ minWidth: 760 }}>
                <thead><tr><th>No.</th><th>Full Name</th><th>Email Address</th><th>Phone Number</th><th>Rank</th><th>Date Registered</th><th>Status</th></tr></thead>
                <tbody>
                  {loading || requestsLoading || listError || requestsError || !viewedLeader || !visibleTeam.length ? (
                    <tr><td colSpan={7} className="member-empty">{loading || requestsLoading ? "Loading team members..." : listError || requestsError || (!viewedLeader ? "This team leader is no longer registered." : teamSearch.trim() ? "No matching team members found." : "No registered team members yet.")}</td></tr>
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

                  <p>{selectedInvite ? "Set the new member’s password to approve the request." : "Create a new member account."}</p>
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

              {selectedInvite && <div className="member-form-group"><label>Team Name</label><input readOnly value={selectedInvite.teamName || ""} /></div>}
              {/* PASSWORD */}

              <div className="member-form-group">
                <label htmlFor="member-password">
                  Password <span>*</span>
                </label>

                <div className="member-password-wrapper">
                  <input
                    id="member-password"
                    type={
                      showPassword ? "text" : "password"
                    }
                    name="password"
                    placeholder="Enter password"
                    value={form.password}
                    onChange={handleChange}
                    autoComplete="new-password"
                    minLength={6}
                    disabled={saving}
                    required
                  />

                  <button
                    type="button"
                    className="member-password-toggle"
                    onClick={() =>
                      setShowPassword(!showPassword)
                    }
                    aria-label={
                      showPassword
                        ? "Hide password"
                        : "Show password"
                    }
                  >
                    {showPassword ? (
                      <EyeOff size={18} />
                    ) : (
                      <Eye size={18} />
                    )}
                  </button>
                </div>

                <small className="member-input-hint">
                  Password must be at least 6 characters.
                </small>
              </div>

              {/* CONFIRM PASSWORD */}

              <div className="member-form-group">
                <label htmlFor="member-confirm-password">
                  Confirm Password <span>*</span>
                </label>

                <div className="member-password-wrapper">
                  <input
                    id="member-confirm-password"
                    type={
                      showConfirmPassword
                        ? "text"
                        : "password"
                    }
                    name="confirmPassword"
                    placeholder="Re-enter password"
                    value={form.confirmPassword}
                    onChange={handleChange}
                    autoComplete="new-password"
                    disabled={saving}
                    required
                  />

                  <button
                    type="button"
                    className="member-password-toggle"
                    onClick={() =>
                      setShowConfirmPassword(
                        !showConfirmPassword
                      )
                    }
                    aria-label={
                      showConfirmPassword
                        ? "Hide confirm password"
                        : "Show confirm password"
                    }
                  >
                    {showConfirmPassword ? (
                      <EyeOff size={18} />
                    ) : (
                      <Eye size={18} />
                    )}
                  </button>
                </div>
              </div>

              {/* ACCOUNT ROLE INFO */}

              <div className="member-role-info">
                <Users size={18} />

                <p>
                  This account will automatically be
                  assigned the <strong>Member</strong> role and
                  starting rank of <strong>No Rank</strong>.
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
                  disabled={saving}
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