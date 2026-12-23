import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { MoreVertical, Users, Gift, Eye, Pencil, Trash2, Trophy, X } from "lucide-react";
import { collection, doc, onSnapshot, query, where, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/sales.css";
import "../../styles/manageMember.css";
import "../../styles/adminRewards.css";

const moneyFormatter = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
});

const formatSales = (cents) => moneyFormatter.format(cents / 100);

const rewardDateFormatter = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
});
function rewardDateMillis(value) {
  const date = value instanceof Date ? value : value?.toDate?.();
  return date instanceof Date && Number.isFinite(date.getTime()) ? date.getTime() : null;
}
function formatRewardDate(value) {
  const millis = rewardDateMillis(value);
  return millis === null ? "Date unavailable" : rewardDateFormatter.format(millis);
}
function sortRewards(records) {
  return [...records].sort((a, b) =>
    (rewardDateMillis(b.createdAt) ?? -Infinity) - (rewardDateMillis(a.createdAt) ?? -Infinity) ||
    a.id.localeCompare(b.id)
  );
}

// Use the same historical approved package prices as MemberDashboard.
function buildLeaderSales(members, invites) {
  const approved = invites.filter((invite) => invite.status === "approved");
  const approvedInviteById = new Map(approved.map((invite) => [invite.id, invite]));

  // Recognize legacy invited members even if their profile lacks inviterId.
  const approvedInviteMemberIds = new Set(
    approved.map((invite) => invite.memberUid || invite.id)
  );

  const directLeaders = members.filter(
    (member) =>
      member.role === "member" &&
      !member.inviterId &&
      !member.inviteRequestId &&
      !approvedInviteMemberIds.has(member.id)
  );

  const personalByInviter = new Map();
  const directMembersByInviter = new Map();
  const memberById = new Map(members.map((member) => [member.id, member]));

  approved.forEach((invite) => {
    const inviterId = invite.inviterId;
    if (typeof inviterId !== "string" || !inviterId) return;

    // MemberDashboard counts unique approved direct member UIDs.
    // Even an approved invitation without a package can establish membership.
    const memberId = invite.memberUid;
    if (typeof memberId === "string" && memberId && memberId !== inviterId) {
      if (!directMembersByInviter.has(inviterId)) {
        directMembersByInviter.set(inviterId, new Map());
      }
      const membersOfInviter = directMembersByInviter.get(inviterId);
      if (!membersOfInviter.has(memberId)) membersOfInviter.set(memberId, invite);
    }

    if (typeof invite.packageId !== "string" || !invite.packageId.trim()) return;

    const totals = personalByInviter.get(inviterId) || { cents: 0, invalid: 0 };
    const cents =
      typeof invite.packagePrice === "number" &&
      invite.packagePrice >= 0 &&
      Number.isSafeInteger(Math.round(invite.packagePrice * 100))
        ? Math.round(invite.packagePrice * 100)
        : null;

    if (cents === null) totals.invalid += 1;
    else totals.cents += cents;

    personalByInviter.set(inviterId, totals);
  });

  // Apply the exact same group-sales formula to every member, including
  // indirect members: own personal sales plus their direct members' sales.
  const groupSalesByMember = new Map();
  function getGroupSales(memberId) {
    if (groupSalesByMember.has(memberId)) return groupSalesByMember.get(memberId);
    const own = personalByInviter.get(memberId) || { cents: 0, invalid: 0 };
    let cents = own.cents;
    let invalid = own.invalid;
    const directMembers = directMembersByInviter.get(memberId) || new Map();
    directMembers.forEach((_invite, childId) => {
      const childSales = personalByInviter.get(childId) || { cents: 0, invalid: 0 };
      cents += childSales.cents;
      invalid += childSales.invalid;
    });
    const result = { cents, invalid };
    groupSalesByMember.set(memberId, result);
    return result;
  }

  return directLeaders
    .map((leader) => {
      const own = personalByInviter.get(leader.id) || { cents: 0, invalid: 0 };
      const { cents: groupCents, invalid: groupInvalid } = getGroupSales(leader.id);

      // Walk the complete approved invitation network for display. A member
      // appears once, at their nearest level, even with duplicate/cyclic data.
      // Keep indirect members separate from the existing group-sales calculation.
      const groupMembers = [];
      const seen = new Set([leader.id]);
      const queue = [{ id: leader.id, name: leader.name || "Unknown leader", level: 0 }];
      for (let index = 0; index < queue.length; index++) {
        const parent = queue[index];
        const children = directMembersByInviter.get(parent.id) || new Map();
        const sortedChildren = Array.from(children, ([memberId, invite]) => {
          const profile = memberById.get(memberId);
          // Show the package purchased by this member at registration, not
          // the package sales generated by any invitations they made.
          const linkedInvite = approvedInviteById.get(profile?.inviteRequestId);
          const registrationInvite = linkedInvite?.memberUid === memberId &&
            linkedInvite.inviterId === parent.id ? linkedInvite : invite;
          const availedPackageCents =
            typeof registrationInvite.packageId === "string" &&
            registrationInvite.packageId.trim() &&
            typeof registrationInvite.packagePrice === "number" &&
            registrationInvite.packagePrice >= 0 &&
            Number.isSafeInteger(Math.round(registrationInvite.packagePrice * 100))
              ? Math.round(registrationInvite.packagePrice * 100)
              : null;
          return {
            id: memberId,
            name: profile?.name || invite.fullName || "Unknown member",
            email: profile?.email || invite.email || "",
            rank: profile?.rank || "—",
            memberNumber: profile?.memberNumber || "",
            availedPackageCents,
            personalCents: personalByInviter.get(memberId)?.cents || 0,
            personalInvalid: personalByInviter.get(memberId)?.invalid || 0,
            historical: !profile,
            level: parent.level + 1,
            inviterName: parent.name,
          };
        }).sort((a, b) => a.name.localeCompare(b.name, "en-PH") || a.id.localeCompare(b.id));

        for (const child of sortedChildren) {
          if (seen.has(child.id)) continue;
          seen.add(child.id);
          groupMembers.push(child);
          queue.push(child);
        }
      }

      return {
        id: leader.id,
        name: leader.name || "Unknown member",
        memberNumber: leader.memberNumber || "",
        email: leader.email || "",
        groupMembers,
        rank: leader.rank || "No Rank",
        personalCents: own.cents,
        groupCents,
        groupInvalid,
      };
    })
    .sort((a, b) =>
      b.groupCents - a.groupCents ||
      a.name.localeCompare(b.name, "en-PH") ||
      a.id.localeCompare(b.id)
    );
}

// Resolve group reward recipients by UID within the selected leader's network.
function resolveRewardTargets(leaders, dialog, uid) {
  if (!dialog || dialog.uid !== uid) return { leader: null, recipient: null };
  const leader = leaders.find((item) => item.id === (dialog.groupLeaderId || dialog.id)) || null;
  const recipient = dialog.groupLeaderId
    ? leader?.groupMembers.find((member) => member.id === dialog.id) || null
    : leader;
  return { leader, recipient };
}

function parentGroupDialog(dialog, uid) {
  return dialog?.groupLeaderId
    ? { type: "group", id: dialog.groupLeaderId, uid }
    : null;
}

export default function AdminRewards() {
  const { user, role } = useAuth();
  const uid = user?.uid;
  const [data, setData] = useState(null);
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [groupLevel, setGroupLevel] = useState("1");
  const [rewardHistory, setRewardHistory] = useState(null);
  const [historyMenuId, setHistoryMenuId] = useState(null);
  const [historyAction, setHistoryAction] = useState(null);
  const [historyNotice, setHistoryNotice] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [rewardForm, setRewardForm] = useState({ rewardName: "", rewardDetails: "" });
  const [rewardError, setRewardError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(null);
  const accountRef = useRef(null);

  useEffect(() => {
    accountRef.current = role === "admin" ? uid : null;
    setMenu(null);
    setDialog(null);
    setHistoryMenuId(null);
    setHistoryAction(null);
    setHistoryNotice("");
    setHistoryError("");
    setRewardForm({ rewardName: "", rewardDetails: "" });
    setRewardError("");
    setSuccess("");
    setSaving(false);
    saveLock.current = null;
    return () => { accountRef.current = null; saveLock.current = null; };
  }, [uid, role]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event) => { if (event.key === "Escape") close(); };
    document.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || saveLock.current) return;
      if (menu) setMenu(null);
      else if (historyMenuId) setHistoryMenuId(null);
      else if (historyAction) {
        setHistoryAction(null);
        setHistoryError("");
      } else {
        setDialog(parentGroupDialog(dialog, uid));
        setHistoryNotice("");
        setHistoryError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, uid, menu, historyMenuId, historyAction]);

  // Read only rewards for the leader whose View Rewards dialog is open.
  useEffect(() => {
    setRewardHistory(null);
    if (role !== "admin" || !uid || dialog?.type !== "history" || dialog.uid !== uid) return;

    const recipientId = dialog.id;
    let active = true;
    const stop = onSnapshot(
      query(collection(db, "rewards"), where("memberId", "==", recipientId)),
      (snapshot) => {
        if (!active) return;
        setRewardHistory({
          uid,
          recipientId,
          rows: sortRewards(snapshot.docs.map((document) => ({
            ...document.data(),
            id: document.id,
          }))),
          error: "",
        });
      },
      (error) => {
        if (!active) return;
        console.error("Admin Rewards history:", error);
        setRewardHistory({
          uid,
          recipientId,
          rows: [],
          error: "Unable to load rewards. Check your connection and Firestore permissions.",
        });
      }
    );
    return () => { active = false; stop(); };
  }, [uid, role, dialog]);

  useEffect(() => {
    setData(null);
    if (role !== "admin" || !uid) return;

    let active = true;
    const sources = {
      members: query(collection(db, "users"), where("role", "==", "member")),
      invites: query(
        collection(db, "memberInvites"),
        where("status", "==", "approved")
      ),
    };

    const stops = Object.entries(sources).map(([key, source]) =>
      onSnapshot(
        source,
        (snapshot) => {
          if (!active) return;
          setData((previous) => ({
            ...(previous?.uid === uid ? previous : { uid }),
            [key]: snapshot.docs.map((document) => ({
              ...document.data(),
              id: document.id,
            })),
            [key + "Error"]: "",
          }));
        },
        (error) => {
          if (!active) return;
          console.error("Admin Rewards " + key + ":", error);
          setData((previous) => ({
            ...(previous?.uid === uid ? previous : { uid }),
            [key]: null,
            [key + "Error"]: "Unable to load " + key + ". Check your connection and Firestore permissions.",
          }));
        }
      )
    );

    return () => {
      active = false;
      stops.forEach((stop) => stop());
    };
  }, [uid, role]);

  const currentData = data?.uid === uid ? data : null;
  const error = [currentData?.membersError, currentData?.invitesError]
    .filter(Boolean)
    .join(" ");
  const loading =
    !Array.isArray(currentData?.members) ||
    !Array.isArray(currentData?.invites);

  const leaders = useMemo(
    () => buildLeaderSales(currentData?.members || [], currentData?.invites || []),
    [currentData]
  );


  const { leader: selectedLeader, recipient: selectedRecipient } =
    resolveRewardTargets(leaders, dialog, uid);
  const menuTarget = menu?.uid === uid
    ? menu.scope === "group"
      ? dialog?.type === "group" && selectedLeader?.id === menu.groupLeaderId
        ? selectedLeader.groupMembers.find((member) => member.id === menu.id) || null
        : null
      : leaders.find((leader) => leader.id === menu.id) || null
    : null;

  const currentRewardHistory = dialog?.type === "history" &&
    rewardHistory?.uid === uid && rewardHistory?.recipientId === dialog.id
    ? rewardHistory : null;

  const levelOptions = Array.from(new Set([
    1, ...(selectedLeader?.groupMembers || []).map((member) => member.level),
  ])).sort((a, b) => a - b);
  const activeGroupLevel = groupLevel === "all" || levelOptions.includes(Number(groupLevel))
    ? groupLevel : "1";
  const visibleGroupMembers = (selectedLeader?.groupMembers || []).filter(
    (member) => activeGroupLevel === "all" || member.level === Number(activeGroupLevel)
  );

  function toggleMenu(event, target, scope = "leader") {
    if (saveLock.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.min(220, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const menuHeight = scope === "leader" ? 150 : 104;
    const top = rect.bottom + 8 + menuHeight > window.innerHeight
      ? Math.max(8, rect.top - menuHeight) : rect.bottom + 8;
    setMenu((previous) => previous?.id === target.id && previous?.scope === scope ? null : {
      id: target.id, uid, left, top, width, scope,
      groupLeaderId: scope === "group" ? selectedLeader?.id : null,
    });
  }

  function openDialog(target, type, scope = "leader") {
    if (saveLock.current || role !== "admin" || !uid || !target) return;
    if (scope === "group" && (dialog?.type !== "group" || !selectedLeader ||
        !selectedLeader.groupMembers.some((member) => member.id === target.id) ||
        type === "group" || (type === "reward" && target.historical))) return;
    setMenu(null);
    setDialog({
      type, id: target.id, uid,
      ...(scope === "group" ? { groupLeaderId: selectedLeader.id } : {}),
    });
    if (scope !== "group") setGroupLevel("1");
    setHistoryMenuId(null);
    setHistoryAction(null);
    setHistoryNotice("");
    setHistoryError("");
    setRewardForm({ rewardName: "", rewardDetails: "" });
    setRewardError("");
    setSuccess("");
  }

  function closeDialog() {
    if (saveLock.current) return;
    setMenu(null);
    setDialog(parentGroupDialog(dialog, uid));
    setHistoryMenuId(null);
    setHistoryAction(null);
    setHistoryError("");
    setHistoryNotice("");
  }

  function startHistoryAction(reward, mode) {
    if (role !== "admin" || !uid || saveLock.current ||
        dialog?.type !== "history" || !selectedRecipient ||
        reward.memberId !== selectedRecipient.id) return;
    setHistoryMenuId(null);
    setHistoryNotice("");
    setHistoryError("");
    setHistoryAction({
      mode,
      id: reward.id,
      memberId: reward.memberId,
      originalName: reward.rewardName,
      originalDetails: reward.rewardDetails,
    });
    setRewardForm({
      rewardName: typeof reward.rewardName === "string" ? reward.rewardName : "",
      rewardDetails: typeof reward.rewardDetails === "string" ? reward.rewardDetails : "",
    });
  }

  function cancelHistoryAction() {
    if (saveLock.current) return;
    setHistoryAction(null);
    setHistoryError("");
    setRewardForm({ rewardName: "", rewardDetails: "" });
  }

  async function saveHistoryAction(event) {
    event.preventDefault();
    if (role !== "admin" || !uid || !selectedRecipient ||
        dialog?.type !== "history" || dialog.uid !== uid ||
        !historyAction || historyAction.memberId !== selectedRecipient.id ||
        saveLock.current || error || loading) return;

    const action = historyAction;
    const isEdit = action.mode === "edit";
    if (!isEdit && action.mode !== "delete") return;
    const rewardName = rewardForm.rewardName.trim();
    const rewardDetails = rewardForm.rewardDetails.trim();
    if (isEdit && (!rewardName || rewardName.length > 150 ||
        !rewardDetails || rewardDetails.length > 2000)) {
      setHistoryError("Enter a reward name and details within the allowed lengths.");
      return;
    }

    const token = Symbol("reward-history-action");
    saveLock.current = token;
    setSaving(true);
    setHistoryError("");
    setHistoryNotice("");
    const stillCurrent = () => accountRef.current === uid && saveLock.current === token;
    try {
      const rewardRef = doc(db, "rewards", action.id);
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(rewardRef);
        if (!snapshot.exists() || snapshot.data().memberId !== action.memberId) {
          throw new Error("REWARD_NOT_FOUND");
        }
        const current = snapshot.data();
        if (current.rewardName !== action.originalName ||
            current.rewardDetails !== action.originalDetails) {
          throw new Error("REWARD_CHANGED");
        }
        if (isEdit) {
          // Leave memberId, createdBy, and createdAt unchanged.
          transaction.update(rewardRef, { rewardName, rewardDetails });
        } else {
          transaction.delete(rewardRef);
        }
      });
      if (!stillCurrent()) return;
      setHistoryAction(null);
      setHistoryNotice(isEdit ? "Reward updated successfully." : "Reward deleted successfully.");
      setRewardForm({ rewardName: "", rewardDetails: "" });
    } catch (err) {
      console.error("Reward history action:", err);
      if (!stillCurrent()) return;
      setHistoryError(err.message === "REWARD_NOT_FOUND"
        ? "This reward no longer exists. Cancel and check the list."
        : err.message === "REWARD_CHANGED"
        ? "This reward was changed. Cancel and reopen it before trying again."
        : err.code === "permission-denied"
        ? "Permission denied. Publish the admin-only reward update/delete rules."
        : "Unable to confirm this change. Check your connection and the reward list before retrying.");
    } finally {
      if (stillCurrent()) {
        saveLock.current = null;
        setSaving(false);
      }
    }
  }

  async function saveReward(event) {
    event.preventDefault();
    if (role !== "admin" || !uid || !selectedRecipient || selectedRecipient.historical ||
        dialog?.type !== "reward" || dialog.uid !== uid || saveLock.current || error || loading) return;

    const rewardName = rewardForm.rewardName.trim();
    const rewardDetails = rewardForm.rewardDetails.trim();
    if (!rewardName || rewardName.length > 150 ||
        !rewardDetails || rewardDetails.length > 2000) {
      setRewardError("Enter a reward name and details within the allowed lengths.");
      return;
    }

    const recipient = selectedRecipient;
    const token = Symbol("reward");
    saveLock.current = token;
    setSaving(true);
    setRewardError("");
    const stillCurrent = () => accountRef.current === uid && saveLock.current === token;

    try {
      // Match ManageMember's transaction and the existing Firestore rules.
      const memberRef = doc(db, "users", recipient.id);
      const rewardRef = doc(collection(db, "rewards"));
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(memberRef);
        if (!snapshot.exists() || snapshot.data().role !== "member") {
          throw new Error("MEMBER_NOT_FOUND");
        }
        transaction.set(rewardRef, {
          memberId: recipient.id,
          rewardName,
          rewardDetails,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
      });
      if (!stillCurrent()) return;
      setSuccess(`Reward added for ${recipient.name}.`);
      setDialog(parentGroupDialog(dialog, uid));
      setRewardForm({ rewardName: "", rewardDetails: "" });
    } catch (err) {
      console.error("Reward creation error:", err);
      if (stillCurrent()) {
        setRewardError(err.message === "MEMBER_NOT_FOUND"
          ? "This member is no longer registered."
          : err.code === "permission-denied"
          ? "Permission denied. Check the rewards Firestore rules."
          : "Unable to confirm reward creation. Check the member's rewards before retrying.");
      }
    } finally {
      if (stillCurrent()) {
        saveLock.current = null;
        setSaving(false);
      }
    }
  }

  if (role !== "admin" || !uid) return null;

  return (
    <div className="sales-page">
      <header>
        <h1 className="page-title">Rewards</h1>
      </header>

      {success && !dialog && <div className="member-success" role="status"><span>{success}</span><button type="button" aria-label="Dismiss" onClick={() => setSuccess("")}><X size={18}/></button></div>}
      <section className="sales-card">
        <div className="sales-header">
          <div>
            <h2>Leader List</h2>
            <p>Approved invitation package sales, all time. A trophy marks the top 5 leaders with positive group sales.</p>
          </div>
        </div>

        {error ? (
          <div className="sales-error" role="alert">{error}</div>
        ) : loading ? (
          <p role="status">Loading leaders and sales...</p>
        ) : (
          <>
            <div className="sales-scroll">
              <table className="sales-table">
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Leader Name</th>
                    <th>Rank</th>
                    <th>Total Personal Sales</th>
                    <th>Total Group Sales</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {leaders.length ? leaders.map((leader, index) => {
                    const highlighted = index < 5 && leader.groupCents > 0;
                    return (
                    <tr key={leader.id}>
                      <td>{index + 1}</td>
                      <td>
                        <strong style={{display:"inline-flex",alignItems:"center",gap:7,maxWidth:"100%",overflowWrap:"anywhere"}}>
                          {highlighted && (
                            <span title={`Top 5 leader — position ${index + 1}`}
                              role="img" aria-label={`Top 5 leader, position ${index + 1}`}
                              style={{display:"inline-flex",flexShrink:0,color:"#b88a32"}}>
                              <Trophy size={18} aria-hidden="true"/>
                            </span>
                          )}
                          <span>{leader.name}</span>
                        </strong>
                        {leader.memberNumber && (
                          <small>Member #{leader.memberNumber}</small>
                        )}
                      </td>
                      <td>{leader.rank}</td>
                      <td className="sales-money">{formatSales(leader.personalCents)}</td>
                      <td className="sales-money">{formatSales(leader.groupCents)}</td>
                      <td>
                        <button type="button"
                          aria-label={`Actions for ${leader.name}`}
                          aria-expanded={menu?.scope === "leader" && menu?.id === leader.id}
                          disabled={saving}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => toggleMenu(event, leader)}
                          style={{background:"transparent",border:0,padding:8,cursor:"pointer",color:"inherit"}}>
                          <MoreVertical size={20}/>
                        </button>
                      </td>
                    </tr>
                    );
                  }) : (
                    <tr><td colSpan={6}>No directly registered leaders found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="sales-note">
              {leaders.length} leader(s). Group sales include personal sales and
              the personal sales of direct members only.
            </p>
            {leaders.some((leader) => leader.groupInvalid > 0) && (
              <p className="sales-error" role="status">
                Some approved packages have invalid prices and are excluded from the totals.
              </p>
            )}
          </>
        )}
      </section>

      {menu && menuTarget && createPortal(
        <div
          onPointerDown={(event) => event.stopPropagation()}
          style={{position:"fixed",left:menu.left,top:menu.top,width:menu.width,
            zIndex:100000,background:"#fff",border:"1px solid #f1d9e4",
            borderRadius:8,padding:4,boxShadow:"0 8px 24px #0002",boxSizing:"border-box",
            maxHeight:`calc(100vh - ${menu.top + 8}px)`,overflowY:"auto"}}>
          {menu.scope === "leader" && <button type="button" onClick={() => openDialog(menuTarget, "group")}
            style={{display:"flex",alignItems:"center",gap:8,width:"100%",border:0,background:"transparent",
              padding:10,cursor:"pointer",color:"#4a2c3a",textAlign:"left"}}>
            <Users size={16}/> View All Group Members
          </button>}
          <button type="button" disabled={menuTarget.historical}
            title={menuTarget.historical ? "The member is no longer registered" : undefined}
            onClick={() => openDialog(menuTarget, "reward", menu.scope)}
            style={{display:"flex",alignItems:"center",gap:8,width:"100%",border:0,background:"transparent",
              padding:10,cursor:"pointer",color:"#4a2c3a",textAlign:"left"}}>
            <Gift size={16}/> Add Reward
          </button>
          <button type="button" onClick={() => openDialog(menuTarget, "history", menu.scope)}
            style={{display:"flex",alignItems:"center",gap:8,width:"100%",border:0,background:"transparent",
              padding:10,cursor:"pointer",color:"#4a2c3a",textAlign:"left"}}>
            <Eye size={16}/> View Rewards
          </button>
        </div>, document.body
      )}

      {dialog?.uid === uid && createPortal(
        <div className="member-modal-overlay" onClick={closeDialog}>
          <div
            className={`member-modal${dialog.type === "group" ? " rewards-group-modal" : ""}`}
            role="dialog" aria-modal="true" aria-labelledby="rewards-dialog-title"
            onClick={(event) => event.stopPropagation()}
            style={{maxHeight:"90vh",overflowY:"auto",boxSizing:"border-box"}}>
            <div className="member-modal-header">
              <div className="member-modal-title">
                <div className="member-modal-icon">
                  {dialog.type === "group" ? <Users size={23}/> : dialog.type === "history" ? <Eye size={23}/> : <Gift size={23}/>}
                </div>
                <div>
                  <h2 id="rewards-dialog-title">{dialog.type === "group" ? "Group Members" : dialog.type === "history" ? "View Rewards" : "Add Reward"}</h2>
                  <p>{dialog.type === "group" ? "Approved members connected to this leader at every invitation level." : dialog.type === "history" ? "Rewards previously assigned to the selected member." : "Assign a reward to the selected member."}</p>
                </div>
              </div>
              <button type="button" className="member-close-btn" aria-label="Close"
                disabled={saving} onClick={closeDialog}><X size={23}/></button>
            </div>

            {error || loading ? (
              <p role={error ? "alert" : "status"}>{error || "Loading leader..."}</p>
            ) : !selectedLeader || !selectedRecipient ? (
              <p role="alert">This leader or member is no longer available.</p>
            ) : dialog.type === "group" ? (
              <>
                {success && <div className="member-success" role="status"><span>{success}</span><button type="button" aria-label="Dismiss" onClick={() => setSuccess("")}><X size={18}/></button></div>}
                <div className="rewards-group-leader">
                  <span className="rewards-group-leader-icon"><Users size={20}/></span>
                  <div>
                    <strong>{selectedLeader.name}</strong>
                    <span>{selectedLeader.groupMembers.length} group member(s) · {selectedLeader.groupMembers.filter(member => member.level === 1).length} direct</span>
                  </div>
                </div>
                <div className="rewards-group-summary">
                  <div className="rewards-group-stat">
                    <span>Leader Personal Sales</span>
                    <strong>{formatSales(selectedLeader.personalCents)}</strong>
                  </div>
                  <div className="rewards-group-stat rewards-group-stat-total">
                    <span>Total Group Sales</span>
                    <strong>{formatSales(selectedLeader.groupCents)}</strong>
                  </div>
                </div>
                <div className="rewards-group-toolbar">
                  <div className="rewards-group-filter">
                    <label htmlFor="rewards-group-level">Filter by Level</label>
                    <select id="rewards-group-level" value={activeGroupLevel}
                      onChange={(event) => setGroupLevel(event.target.value)}>
                    {levelOptions.map((level) => <option key={level} value={String(level)}>Level {level}{level === 1 ? " (Direct)" : " (Indirect)"}</option>)}
                    <option value="all">All Levels</option>
                    </select>
                  </div>
                  <span className="rewards-group-count">Showing {visibleGroupMembers.length} of {selectedLeader.groupMembers.length} members</span>
                </div>
                <p className="rewards-group-note">Amount Availed Package is the member's saved registration package price. Total Personal Sales is the amount of approved invitation packages credited to that member.</p>
                {visibleGroupMembers.some((member) => member.personalInvalid > 0) && (
                  <p className="member-form-error" role="status">Some invalid package prices were excluded from personal sales.</p>
                )}
                {visibleGroupMembers.some((member) => member.availedPackageCents === null) && (
                  <p className="member-form-error" role="status">Some members have no valid availed package amount recorded. These are shown as —.</p>
                )}
                <div className="rewards-group-table-wrap" tabIndex={0} role="region" aria-label="Group member list, scroll horizontally on smaller screens">
                  <table className="rewards-group-table" style={{minWidth:1200}}>
                    <thead><tr><th>No.</th><th>Member</th><th>Invited By</th><th>Level</th><th>Rank</th><th style={{whiteSpace:"normal"}}>Amount Availed Package</th><th style={{whiteSpace:"normal"}}>Total Personal Sales</th><th style={{width:64,textAlign:"center"}}>Action</th></tr></thead>
                    <tbody>
                      {visibleGroupMembers.length ? visibleGroupMembers.map((member,index) => (
                        <tr key={member.id}>
                          <td>{index+1}</td>
                          <td className="rewards-group-member-cell">
                            <strong>{member.name}</strong>
                            {member.email && <small>{member.email}</small>}
                            {member.historical && <small>Historical member record</small>}
                          </td>
                          <td>{member.inviterName}</td>
                          <td><span className={`rewards-group-level${member.level === 1 ? " is-direct" : ""}`}>Level {member.level}</span><small className="rewards-group-level-type">{member.level === 1 ? "Direct" : "Indirect"}</small></td>
                          <td>{member.rank}</td>
                          <td className="rewards-group-money rewards-group-money-total">{member.availedPackageCents === null ? "—" : formatSales(member.availedPackageCents)}</td>
                          <td className="rewards-group-money">{formatSales(member.personalCents)}</td>
                          <td style={{textAlign:"center"}}>
                            <button type="button" aria-label={`Actions for ${member.name}`}
                              aria-expanded={menu?.scope === "group" && menu?.id === member.id}
                              disabled={saving}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => toggleMenu(event, member, "group")}
                              style={{border:0,background:"transparent",padding:8,borderRadius:8,cursor:"pointer",color:"inherit"}}>
                              <MoreVertical size={20}/>
                            </button>
                          </td>
                        </tr>
                      )) : <tr><td colSpan={8} className="rewards-group-empty">No approved group members at this level.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="member-modal-footer">
                  <button type="button" className="member-cancel-btn" onClick={closeDialog}>Close</button>
                </div>
              </>
            ) : dialog.type === "history" ? (
              <>
                <div className="member-role-info">
                  <Gift size={18}/>
                  <div><strong>{selectedRecipient.name}</strong>
                    {selectedRecipient.email && <span style={{display:"block",overflowWrap:"anywhere"}}>{selectedRecipient.email}</span>}
                  </div>
                </div>
                {historyNotice && <div className="member-success" role="status">{historyNotice}</div>}
                {historyAction ? (
                  <form onSubmit={saveHistoryAction}>
                    {historyError && <div className="member-form-error" role="alert">{historyError}</div>}
                    {historyAction.mode === "edit" ? (
                      <>
                        <h3 style={{margin:"14px 0",color:"#802044"}}>Edit Reward</h3>
                        <div className="member-form-group">
                          <label htmlFor="history-reward-name">Reward Name <span>*</span></label>
                          <input id="history-reward-name" autoFocus required maxLength={150}
                            value={rewardForm.rewardName} disabled={saving}
                            onChange={(event) => {
                              setRewardForm((previous) => ({...previous,rewardName:event.target.value}));
                              setHistoryError("");
                            }}/>
                        </div>
                        <div className="member-form-group">
                          <label htmlFor="history-reward-details">Reward Details <span>*</span></label>
                          <textarea id="history-reward-details" required rows={5} maxLength={2000}
                            value={rewardForm.rewardDetails} disabled={saving}
                            onChange={(event) => {
                              setRewardForm((previous) => ({...previous,rewardDetails:event.target.value}));
                              setHistoryError("");
                            }}
                            style={{width:"100%",boxSizing:"border-box",padding:12,border:"1px solid #f1d9e4",borderRadius:8,font:"inherit",resize:"vertical"}}/>
                        </div>
                      </>
                    ) : (
                      <div style={{margin:"14px 0",padding:15,background:"#fff2f2",border:"1px solid #f1c8c8",borderRadius:10,overflowWrap:"anywhere"}}>
                        <h3 style={{margin:"0 0 8px",color:"#b91c1c"}}>Delete Reward</h3>
                        <p style={{margin:0}}>Permanently delete <strong>{historyAction.originalName || "this reward"}</strong>? It will be removed from the member's Rewards page. This cannot be undone.</p>
                      </div>
                    )}
                    <div className="member-modal-footer">
                      <button type="button" className="member-cancel-btn" disabled={saving} onClick={cancelHistoryAction}>Cancel</button>
                      <button type="submit" className="member-save-btn" disabled={saving}
                        style={historyAction.mode === "delete" ? {background:"#b91c1c",color:"#fff"} : undefined}>
                        {historyAction.mode === "edit" ? <Pencil size={16}/> : <Trash2 size={16}/>}
                        {saving ? "Processing..." : historyAction.mode === "edit" ? "Save Changes" : "Delete Reward"}
                      </button>
                    </div>
                  </form>
                ) : !currentRewardHistory ? (
                  <p role="status">Loading rewards...</p>
                ) : currentRewardHistory.error ? (
                  <div className="member-form-error" role="alert">{currentRewardHistory.error}</div>
                ) : !currentRewardHistory.rows.length ? (
                  <p className="member-empty" style={{padding:"24px 8px",textAlign:"center"}}>No rewards assigned yet.</p>
                ) : (
                  <>
                    <p style={{fontSize:13,color:"#805f6b",margin:"12px 0"}}>{currentRewardHistory.rows.length} reward(s)</p>
                    <div style={{display:"grid",gap:12}}>
                      {currentRewardHistory.rows.map((reward) => (
                        <article key={reward.id}
                          style={{border:"1px solid #e8d3a2",borderRadius:12,padding:14,
                            background:"#fffaf0",minWidth:0,overflowWrap:"anywhere"}}>
                          <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
                            <Gift size={20} color="#b80961" style={{flexShrink:0,marginTop:2}}/>
                            <div style={{minWidth:0,flex:1}}>
                              <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}}>
                                <h3 style={{color:"#b80961",fontSize:16,margin:"0 0 6px",overflowWrap:"anywhere"}}>{reward.rewardName || "Reward"}</h3>
                                <button type="button" aria-label={`Actions for ${reward.rewardName || "reward"}`}
                                  aria-expanded={historyMenuId === reward.id} disabled={saving}
                                  onClick={() => setHistoryMenuId((previous) => previous === reward.id ? null : reward.id)}
                                  style={{display:"grid",placeItems:"center",width:32,height:32,flexShrink:0,border:0,borderRadius:8,background:"transparent",cursor:"pointer",color:"#4a2c3a"}}>
                                  <MoreVertical size={20}/>
                                </button>
                              </div>
                              {historyMenuId === reward.id && (
                                <div style={{display:"flex",justifyContent:"flex-end",gap:8,flexWrap:"wrap",marginBottom:10}}>
                                  <button type="button" onClick={() => startHistoryAction(reward,"edit")} disabled={saving}
                                    style={{display:"inline-flex",alignItems:"center",gap:6,padding:"7px 10px",border:"1px solid #e8d3a2",borderRadius:7,background:"#fff",color:"#4a2c3a",cursor:"pointer"}}>
                                    <Pencil size={15}/> Edit
                                  </button>
                                  <button type="button" onClick={() => startHistoryAction(reward,"delete")} disabled={saving}
                                    style={{display:"inline-flex",alignItems:"center",gap:6,padding:"7px 10px",border:"1px solid #f1c8c8",borderRadius:7,background:"#fff",color:"#b91c1c",cursor:"pointer"}}>
                                    <Trash2 size={15}/> Delete
                                  </button>
                                </div>
                              )}
                              <p style={{margin:"0 0 10px",whiteSpace:"pre-wrap",lineHeight:1.5}}>{reward.rewardDetails || "—"}</p>
                              <small style={{color:"#8b6b79"}}>Assigned: {formatRewardDate(reward.createdAt)}</small>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </>
                )}
                {!historyAction && <div className="member-modal-footer">
                  <button type="button" className="member-cancel-btn" onClick={closeDialog}>{dialog.groupLeaderId ? "Back to Group Members" : "Close"}</button>
                </div>}
              </>
            ) : (
              <form onSubmit={saveReward}>
                {rewardError && <div className="member-form-error" role="alert">{rewardError}</div>}
                <div className="member-role-info"><Users size={18}/><p>Recipient: <strong>{selectedRecipient.name}</strong><br/>{selectedRecipient.email}</p></div>
                <section style={{margin:"16px 0",minWidth:0}} aria-label="Reward Guide">
                  <h3 style={{margin:"0 0 10px",fontSize:16,color:"#802044"}}>Reward Guide</h3>
                  <img
                    src="/lynlou-rewards-banner.png"
                    alt="Lynlou Skin Essentials personal and group sales reward guide"
                    style={{display:"block",width:"100%",maxWidth:"100%",height:"auto",borderRadius:10}}
                  />
                </section>
                <div className="member-form-group">
                  <label htmlFor="rewards-name">Reward Name <span>*</span></label>
                  <input id="rewards-name" autoFocus required maxLength={150}
                    placeholder="Enter reward name" value={rewardForm.rewardName}
                    disabled={saving} onChange={(event) => {
                      setRewardForm((previous) => ({...previous,rewardName:event.target.value})); setRewardError("");
                    }}/>
                </div>
                <div className="member-form-group">
                  <label htmlFor="rewards-details">Reward Details <span>*</span></label>
                  <textarea id="rewards-details" required rows={5} maxLength={2000}
                    placeholder="Enter reward details" value={rewardForm.rewardDetails}
                    disabled={saving} onChange={(event) => {
                      setRewardForm((previous) => ({...previous,rewardDetails:event.target.value})); setRewardError("");
                    }}
                    style={{width:"100%",boxSizing:"border-box",padding:12,border:"1px solid var(--border, #f1d9e4)",
                      borderRadius:8,font:"inherit",resize:"vertical",color:"var(--text-primary, #4a2c3a)"}}/>
                </div>
                <div className="member-modal-footer">
                  <button type="button" className="member-cancel-btn" disabled={saving} onClick={closeDialog}>{dialog.groupLeaderId ? "Back to Group Members" : "Cancel"}</button>
                  <button type="submit" className="member-save-btn" disabled={saving}>
                    <Gift size={17}/>{saving ? "Saving..." : "Save Reward"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>, document.body
      )}
    </div>
  );
}
