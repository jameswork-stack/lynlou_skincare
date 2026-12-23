import { createPortal } from "react-dom";
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { useState, useEffect, useRef } from "react";

import {
  collection,
  query,
  where,
  getDocsFromServer,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";

import {
  ShoppingBag,
  Wallet,
  Package,
  PackageCheck,
  Clock,
  CheckCircle2,
  XCircle,
  Trash2,
  Search,
  MoreVertical,
  Printer,
  Eye,
  CalendarDays,
  UserRound,
  Phone,
  X,
} from "lucide-react";

import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/orders.css";

// Match the profilePhoto format already used in member profiles and the sidebar.
const safeOrderProfilePhoto = value =>
  typeof value === "string" && value.length <= 120000 &&
  /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";

function OrderMemberAvatar({ photo, name }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const initials = (name || "Member").trim().split(/\s+/).filter(Boolean)
    .slice(0, 2).map(part => part.charAt(0).toUpperCase()).join("") || "M";

  return (
    <div
      className="admin-order-icon"
      aria-hidden="true"
      style={{ borderRadius: "50%", overflow: "hidden", position: "relative" }}
    >
      <span style={{ fontSize: "clamp(13px, 3vw, 18px)", fontWeight: 700 }}>
        {initials}
      </span>
      {photo && failedPhoto !== photo && (
        <img
          key={photo}
          src={photo}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedPhoto(photo)}
          style={{
            position: "absolute",
            inset: 0,
            display: "block",
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "center",
          }}
        />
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

const directOrderReasons = {
  leader_inactive: "Team leader is inactive",
  leader_sick: "Team leader is sick",
  leader_away: "Team leader is away / unavailable",
  insufficient_stock: "Team leader has insufficient stock",
};

const getDirectOrderReason = (reason) =>
  directOrderReasons[reason] || reason || "No reason provided";

const allowedTransitions = {
  pending: ["approved", "cancelled"],
  approved: ["completed", "cancelled"],
};

// Preserve completed sales and the rank promotions they may have earned.
const deletableStatuses = ["pending", "approved", "cancelled", "rejected"];
const canDeleteOrder = (order) =>
  !order.leaderId && deletableStatuses.includes(order.status);

const RANK_STAGES = ["No Rank", "Reseller", "Dealer Tier 2", "Dealer Tier 1", "Distributor"];
const RANK_TARGETS = [5, 10, 20, 100];

async function reconcileMemberRank(memberId, productIds, completedOrders) {
  if (!productIds.length) return null;
  const quantities = new Map();
  for (const order of completedOrders) {
    if (order.memberId !== memberId || order.status !== "completed") continue;
    for (const item of Array.isArray(order.items) ? order.items : []) {
      if (!item || typeof item.productId !== "string" || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
      quantities.set(item.productId, Math.min(100, (quantities.get(item.productId) || 0) + item.quantity));
    }
  }

  const memberRef = doc(db, "users", memberId);
  let promoted = null;
  // Each transaction advances one rank, matching existing security rules.
  for (let i = 0; i < RANK_TARGETS.length; i++) {
    const next = await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(memberRef);
      if (!snapshot.exists() || snapshot.data().role !== "member") return null;
      const combined = new Map(quantities);
      for (const item of Array.isArray(snapshot.data().packageRankProducts) ? snapshot.data().packageRankProducts : []) {
        if (!item || typeof item.productId !== "string" || !item.productId || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
        combined.set(item.productId, Math.min(100, (combined.get(item.productId) || 0) + item.quantity));
      }
      const eligible = RANK_TARGETS.reduce((level, target, index) =>
        productIds.every(id => (combined.get(id) || 0) >= target) ? index + 1 : level, 0);
      const current = RANK_STAGES.indexOf(snapshot.data().rank ?? "No Rank");
      if (current < 0 || current >= eligible) return null;
      const rank = RANK_STAGES[current + 1];
      transaction.update(memberRef, { rank, rankUpdatedAt: serverTimestamp() });
      return rank;
    });
    if (!next) break;
    promoted = next;
  }
  return promoted;
}

async function syncOneMember(memberId) {
  if (typeof memberId !== "string" || !memberId) throw new Error("INVALID_MEMBER");
  const [products, orders] = await Promise.all([
    getDocsFromServer(collection(db, "products")),
    getDocsFromServer(query(collection(db, "orders"), where("memberId", "==", memberId))),
  ]);
  return reconcileMemberRank(memberId, products.docs.map(d => d.id), orders.docs.map(d => d.data()));
}

export default function Orders() {
  const { user, role } = useAuth();

  const [allOrders, setOrders] = useState([]);
  const orders = allOrders.filter(order => !order.leaderId);
  const [memberPhones, setMemberPhones] = useState({});
  const [memberProfiles, setMemberProfiles] = useState({});
  const [phonesLoading, setPhonesLoading] = useState(true);
  const [phonesError, setPhonesError] = useState(false);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [actionMenu, setActionMenu] = useState(null);
  const [viewInfo, setViewInfo] = useState(null);
  const menuRef = useRef(null);
  const viewedOrder = orders.find(order => order.id === viewInfo?.id);

  useEffect(() => {
    if (!actionMenu) return;
    const close = () => setActionMenu(null);
    const key = e => { if (e.key === "Escape") { close(); menuRef.current?.focus(); } };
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
  useEffect(() => {
    setActionMenu(null); setViewInfo(null);
  }, [statusFilter, search, role, user?.uid]);
  useEffect(() => {
    if (!viewInfo) return;
    const key = e => { if (e.key === "Escape") setViewInfo(null); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [viewInfo]);
  const toggleMenu = (e, order) => {
    e.stopPropagation();
    menuRef.current = e.currentTarget;
    const rect = e.currentTarget.getBoundingClientRect();
    setActionMenu(old => old?.id === order.id ? null : {
      id: order.id,
      left: Math.max(8, Math.min(rect.right - 210, window.innerWidth - 218)),
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 280)),
    });
  };

  const [confirmAction, setConfirmAction] =
    useState(null);

  const [updating, setUpdating] = useState(false);
  const updatingRef = useRef(false);

  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pdfError, setPdfError] = useState("");
  const [success, setSuccess] = useState("");
  const [rankNotice, setRankNotice] = useState("");
  const [syncingRanks, setSyncingRanks] = useState(false);
  const rankSyncRef = useRef(false);

  // Recover historical or interrupted promotions when an admin opens this page.
  const syncAllRanks = async () => {
    if (role !== "admin" || !user?.uid || rankSyncRef.current || updatingRef.current) return;
    rankSyncRef.current = true;
    setSyncingRanks(true);
    setRankNotice("");
    try {
      const [products, completed, memberProfiles] = await Promise.all([
        getDocsFromServer(collection(db, "products")),
        getDocsFromServer(query(collection(db, "orders"), where("status", "==", "completed"))),
        getDocsFromServer(query(collection(db, "users"), where("role", "==", "member"))),
      ]);
      const productIds = products.docs.map(d => d.id);
      const groups = new Map();
      completed.docs.forEach(d => {
        const order = d.data();
        if (typeof order.memberId !== "string" || !order.memberId) return;
        if (!groups.has(order.memberId)) groups.set(order.memberId, []);
        groups.get(order.memberId).push(order);
      });
      memberProfiles.docs.forEach(d => { if (Array.isArray(d.data().packageRankProducts) && d.data().packageRankProducts.length && !groups.has(d.id)) groups.set(d.id, []); });
      let count = 0;
      let failed = 0;
      for (const [id, memberOrders] of groups) {
        try { if (await reconcileMemberRank(id, productIds, memberOrders)) count++; }
        catch (err) { console.error("Member rank sync:", err); failed++; }
      }
      setRankNotice(failed ? `Rank check finished: ${count} promoted, ${failed} failed. Retry Sync Ranks.` : `Rank check complete: ${count} member(s) promoted.`);
    } catch (err) {
      console.error("Rank reconciliation:", err);
      setRankNotice("Unable to sync ranks. Check your connection and permissions, then retry Sync Ranks.");
    } finally {
      rankSyncRef.current = false;
      setSyncingRanks(false);
    }
  };

  useEffect(() => {
    if (role === "admin" && user?.uid) void syncAllRanks();
  }, [role, user?.uid]);

  // =================================
  // LOAD ALL MEMBER ORDERS
  // =================================

  useEffect(() => {
    if (role !== "admin") {
      setOrders([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const unsubscribe = onSnapshot(
      collection(db, "orders"),
      (snapshot) => {
        const orderList = snapshot.docs.map(
          (document) => ({
            ...document.data(),
            id: document.id,
          })
        );

        // SORT NEWEST ORDERS FIRST

        orderList.sort(
          (a, b) =>
            (b.createdAt?.seconds || 0) -
            (a.createdAt?.seconds || 0)
        );

        setOrders(orderList);
        setLoading(false);
        setError("");
      },
      (err) => {
        console.error("Order loading error:", err);

        setOrders([]);

        setError(
          "Unable to load orders. Please check your access."
        );

        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [role]);

  // LOAD MEMBER CONTACT INFORMATION AND PROFILE PHOTOS FROM FIRESTORE
  // Reuse the existing listener; no extra collection query is needed.
  useEffect(() => {
    setMemberPhones({});
    setMemberProfiles({});
    setPhonesError(false);

    if (role !== "admin" || !user?.uid) {
      setPhonesLoading(false);
      return;
    }

    setPhonesLoading(true);
    const unsubscribe = onSnapshot(
      collection(db, "users"),
      (snapshot) => {
        const phones = Object.create(null);
        const profiles = Object.create(null);
        snapshot.docs.forEach((member) => {
          const data = member.data();
          if (data.role === "member") {
            phones[member.id] = typeof data.phoneNumber === "string"
              ? data.phoneNumber.trim()
              : "";
            profiles[member.id] = {
              name: typeof data.name === "string" ? data.name.trim() : "",
              photo: safeOrderProfilePhoto(data.profilePhoto),
            };
          }
        });
        setMemberPhones(phones);
        setMemberProfiles(profiles);
        setPhonesLoading(false);
        setPhonesError(false);
      },
      (err) => {
        console.error("Member phone loading error:", err);
        setMemberPhones({});
        setMemberProfiles({});
        setPhonesLoading(false);
        setPhonesError(true);
      }
    );

    return () => unsubscribe();
  }, [role, user?.uid]);

  const getMemberPhone = (order) =>
    memberPhones[order.memberId] || "";

  const getPhoneLabel = (order) =>
    phonesLoading ? "Loading..." :
    phonesError ? "Unable to load phone number" :
    getMemberPhone(order) || "Not provided";

  // Generate the order PDF locally; no database writes or external uploads.
  const downloadOrderPdf = (order) => {
    setActionMenu(null);
    setPdfError("");
    if (role !== "admin" || !user?.uid) return;
    try {
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      // Standard PDF fonts do not reliably support the peso symbol.
      const amount = (value, cents) => {
        const n = Number.isSafeInteger(cents) && cents >= 0 ? cents / 100 : value;
        return typeof n === "number" && Number.isFinite(n) && n >= 0
          ? "PHP " + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : "Not recorded";
      };
      const txt = value => String(value ?? "Not recorded").replace(/[\u0000-\u001f\u007f]/g, " ");
      const id = txt(order.id);
      pdf.setProperties({ title: `Order ${id} - Lynlou Skin Essentials` });
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(20);
      pdf.setTextColor(128, 83, 34);
      pdf.text("LYNLOU SKIN ESSENTIALS", 105, 19, { align: "center" });
      pdf.setFontSize(13);
      pdf.setTextColor(184, 9, 97);
      pdf.text("ORDER SUMMARY", 105, 27, { align: "center" });
      pdf.setDrawColor(196, 154, 67);
      pdf.line(14, 32, 196, 32);
      const common = {
        margin: { left: 14, right: 14, top: 15, bottom: 20 },
        styles: { font: "helvetica", fontSize: 10, cellPadding: 3, overflow: "linebreak", textColor: [67, 42, 34], lineColor: [232, 211, 162], lineWidth: 0.2 },
        headStyles: { fillColor: [184, 9, 97], textColor: [255, 255, 255] },
        alternateRowStyles: { fillColor: [255, 250, 239] },
        theme: "grid",
      };
      const details = [
        ["Order ID", id],
        ["Order date", formatDate(order.createdAt)],
        ["Status", statusLabels[order.status] || "Unknown"],
        ["Member name", txt(order.memberName || "Unknown member")],
        ["Email", txt(order.memberEmail || "Not recorded")],
        ["Phone", txt(phonesLoading ? "Not yet loaded" : getPhoneLabel(order))],
        ["Rank at order", txt(order.rank || "Not recorded")],
        ["Member hierarchy level", (order.memberLevelLabel || (Number.isInteger(order.memberLevel) ? `Level ${order.memberLevel}` : "Not recorded"))],
        ["Order route", order.directOrder === true ? "Direct Order to Admin" : order.leaderId ? "Team Leader" : "Regular Admin Order"],
      ];
      if (order.directOrder === true) {
        details.push(["Direct order reason", txt(({leader_inactive:"Team leader is inactive",leader_sick:"Team leader is sick",leader_away:"Team leader is away / unavailable",insufficient_stock:"Team leader has insufficient stock"})[order.directOrderReason] || order.directOrderReason)]);
        details.push(["Member note", txt(order.directOrderNote || "No additional note")]);
        details.push(["Original team leader", txt(memberProfiles[order.originalLeaderId]?.name || order.originalLeaderId || "Not recorded")]);
      }
      if (order.approvedAt) details.push(["Approved", formatDate(order.approvedAt)]);
      if (order.completedAt) details.push(["Completed", formatDate(order.completedAt)]);
      if (order.cancelledAt) details.push(["Disapproved", formatDate(order.cancelledAt)]);
      autoTable(pdf, { ...common, startY: 37, head: [["Order / Member Information", "Details"]], body: details, columnStyles: { 0: { cellWidth: 55, fontStyle: "bold" } } });
      const items = Array.isArray(order.items) ? order.items : [];
      autoTable(pdf, {
        ...common,
        startY: pdf.lastAutoTable.finalY + 8,
        head: [["Product Name", "Unit Price", "Qty", "Subtotal"]],
        body: items.length ? items.map(item => [
          txt(item?.productName || "Unknown product"),
          amount(item?.price, item?.unitPriceCents),
          txt(item?.quantity),
          amount(item?.subtotal, Number.isSafeInteger(item?.unitPriceCents) && Number.isSafeInteger(item?.quantity) ? item.unitPriceCents * item.quantity : undefined),
        ]) : [["No items recorded", "", "", ""]],
        columnStyles: { 0: { cellWidth: 72 }, 1: { cellWidth: 42, halign: "right" }, 2: { cellWidth: 18, halign: "center" }, 3: { cellWidth: 50, halign: "right" } },
      });
      autoTable(pdf, {
        ...common, startY: pdf.lastAutoTable.finalY + 6,
        body: [["Total Quantity", txt(order.totalQuantity)], ["TOTAL AMOUNT", amount(order.totalPrice, order.totalCents)]],
        styles: { ...common.styles, fontStyle: "bold", fontSize: 12 },
        columnStyles: { 0: { cellWidth: 100 }, 1: { halign: "right", textColor: [184, 9, 97] } },
        rowPageBreak: "avoid",
      });
      const pages = pdf.getNumberOfPages();
      for (let page = 1; page <= pages; page++) {
        pdf.setPage(page);
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        pdf.setTextColor(121, 97, 79);
        pdf.text("Order record - not an official tax invoice", 14, 284);
        pdf.text(`Page ${page} of ${pages}`, 196, 284, { align: "right" });
      }
      pdf.save(`Lynlou-Order-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`);
    } catch (err) {
      console.error("Order PDF error:", err);
      setPdfError("Unable to generate the order PDF. Please try again.");
    }
  };

  // =================================
  // SUMMARY CARDS
  // =================================

  // Sum the same admin order list as the count cards, regardless of filters.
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
    {
      title: "No. of Orders",
      value: orders.length,
      icon: ShoppingBag,
      type: "all",
    },
    {
      title: "Pending",
      value: orders.filter(
        (order) => order.status === "pending"
      ).length,
      icon: Clock,
      type: "pending",
    },
    {
      title: "Approved",
      value: orders.filter(
        (order) => order.status === "approved"
      ).length,
      icon: CheckCircle2,
      type: "approved",
    },
    {
      title: "Completed",
      value: orders.filter(
        (order) => order.status === "completed"
      ).length,
      icon: PackageCheck,
      type: "completed",
    },
    {
      title: "Disapproved",
      value: orders.filter(
        (order) => order.status === "cancelled"
      ).length,
      icon: XCircle,
      type: "cancelled",
    },
  ];

  // =================================
  // SEARCH AND FILTER ORDERS
  // =================================

  const filteredOrders = orders.filter((order) => {
    const keyword = search.trim().toLowerCase();

    const matchesSearch =
      order.id.toLowerCase().includes(keyword) ||
      (order.memberName || "")
        .toLowerCase()
        .includes(keyword) ||
      (order.memberEmail || "")
        .toLowerCase()
        .includes(keyword) ||
      getMemberPhone(order).toLowerCase().includes(keyword) ||
      (order.items || []).some((item) =>
        (item.productName || "")
          .toLowerCase()
          .includes(keyword)
      );

    const matchesStatus =
      statusFilter === "all" ||
      order.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  // =================================
  // EXPAND ORDER DETAILS
  // =================================

  // =================================
  // OPEN CONFIRMATION MODAL
  // =================================

  const openConfirmAction = (order, newStatus) => {
    if (updatingRef.current || rankSyncRef.current) return;
    if (newStatus === "delete" && !canDeleteOrder(order)) return;

    setActionMenu(null);
    setActionError("");
    setSuccess("");

    setConfirmAction({
      orderId: order.id,
      memberName: order.memberName,
      currentStatus: order.status,
      newStatus,
      totalPrice: order.totalPrice,
    });
  };

  const closeConfirmAction = () => {
    if (updatingRef.current) return;

    setConfirmAction(null);
    setActionError("");
  };

  // =================================
  // UPDATE ORDER STATUS
  // =================================

  const handleUpdateStatus = async () => {
    if (!confirmAction || updatingRef.current || rankSyncRef.current) return;

    if (!user || role !== "admin") {
      setActionError(
        "Only administrators can update orders."
      );

      return;
    }

    updatingRef.current = true;
    setUpdating(true);
    setActionError("");
    setSuccess("");

    const {
      orderId,
      currentStatus,
      newStatus,
    } = confirmAction;

    try {
      const orderRef = doc(db, "orders", orderId);

      const completedMemberId = await runTransaction(db, async (transaction) => {
        const orderSnapshot =
          await transaction.get(orderRef);

        if (!orderSnapshot.exists()) {
          throw new Error("ORDER_NOT_FOUND");
        }

        const orderData = orderSnapshot.data();
        if (orderData.leaderId) throw new Error("ORDER_ASSIGNED_TO_LEADER");

        // CHECK IF ORDER STATUS HAS ALREADY CHANGED

        if (orderData.status !== currentStatus) {
          throw new Error("ORDER_STATUS_CHANGED");
        }

        if (newStatus === "delete") {
          if (!canDeleteOrder(orderData)) {
            throw new Error("ORDER_DELETE_NOT_ALLOWED");
          }

          // Firestore does not cascade deletes. Remove the three possible
          // private price-validation documents in the same transaction.
          for (const chunkId of ["0", "3", "6"]) {
            transaction.delete(doc(orderRef, "validation", chunkId));
          }
          transaction.delete(orderRef);
          return null;
        }

        const allowed =
          allowedTransitions[orderData.status] || [];

        if (!allowed.includes(newStatus)) {
          throw new Error("INVALID_STATUS");
        }

        const updateData = {
          status: newStatus,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        };

        // RECORD STATUS UPDATE DATE

        if (newStatus === "approved") {
          updateData.approvedAt = serverTimestamp();
        }

        if (newStatus === "completed") {
          updateData.completedAt = serverTimestamp();
        }

        if (newStatus === "cancelled") {
          updateData.cancelledAt = serverTimestamp();
        }

        transaction.update(orderRef, updateData);
        return orderData.memberId;
      });

      // Order completion has committed. A rank failure must not report it as failed.
      let promotedRank = null;
      if (newStatus === "completed") {
        try {
          promotedRank = await syncOneMember(completedMemberId);
        } catch (rankErr) {
          console.error("Rank promotion error:", rankErr);
          setRankNotice("Order completed, but rank verification failed. Click Sync Ranks to retry.");
        }
      }

      setSuccess(
        `Order #${formatOrderId(orderId)} was successfully ${newStatus === "delete" ? "deleted" : newStatus === "cancelled" ? "disapproved" : newStatus}.` + (promotedRank ? ` Member promoted to ${promotedRank}!` : "")
      );

      setConfirmAction(null);
    } catch (err) {
      console.error("Order update error:", err);

      if (err.message === "ORDER_NOT_FOUND") {
        setActionError("This order no longer exists.");
      } else if (
        err.message === "ORDER_STATUS_CHANGED"
      ) {
        setActionError(
          "The order status has already changed. " +
          "Close this form and check the latest status."
        );
      } else if (err.message === "ORDER_ASSIGNED_TO_LEADER") {
        setActionError("This order is assigned to a team leader. Close this form and refresh the list.");
      } else if (err.message === "ORDER_DELETE_NOT_ALLOWED") {
        setActionError("This order cannot be deleted. Completed orders are protected.");
      } else if (err.message === "INVALID_STATUS") {
        setActionError(
          "This order cannot be changed to that status."
        );
      } else if (err.code === "permission-denied") {
        setActionError(
          "Permission denied. Please check your Firestore rules."
        );
      } else {
        setActionError(
          newStatus === "delete"
            ? "Unable to delete the order. Please try again."
            : "Unable to update the order. Please try again."
        );
      }
    } finally {
      updatingRef.current = false;
      setUpdating(false);
    }
  };

  const actionLabels = {
    approved: "Approve Order",
    completed: "Complete Order",
    cancelled: "Disapprove Order",
    delete: "Delete Order",
  };

  const actionDescriptions = {
    approved: "This order will be marked as approved.",
    completed: "This order will be marked as completed.",
    cancelled:
      "This order will be disapproved and cannot be restored from this page.",
    delete: "This will permanently remove the order and its validation records. This action cannot be undone.",
  };

  return (
    <div className="admin-orders-page">

      {/* PAGE HEADER */}

      <div className="admin-orders-header">
        <h1 className="page-title">Orders</h1>

        <p>
          Manage orders submitted directly to the admin.
        </p>
      </div>

      <div style={{ marginBottom: 20 }}>
        <button type="button" className="admin-order-btn approve"
          disabled={syncingRanks || updating || !!confirmAction}
          onClick={syncAllRanks}>
          {syncingRanks ? "Checking Member Ranks..." : "Sync Ranks"}
        </button>
        {rankNotice && <p role="status" style={{ marginTop: 8 }}>{rankNotice}</p>}
      </div>

      {/* SUCCESS MESSAGE */}

      {success && (
        <div className="admin-orders-success" role="status">
          <CheckCircle2 size={21} />

          <span>{success}</span>

          <button
            onClick={() => setSuccess("")}
            aria-label="Dismiss message"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {pdfError && <div className="admin-order-action-error" role="alert">{pdfError}</div>}

      {/* SUMMARY CARDS */}

      <div className="admin-orders-summary">

        <div
          className="admin-orders-summary-card admin-orders-total-amount"
          style={{ cursor: "default", textAlign: "left", minWidth: 0 }}
          title="Total amount of all admin orders, including disapproved orders"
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

      {/* ORDER LIST HEADER */}

      <div className="admin-orders-list-header">

        <div>
          <h2>Member Orders</h2>

          <p>Showing orders submitted directly to the admin.</p>
        </div>

        <div className="admin-orders-filters">

          {/* SEARCH */}

          <div className="admin-orders-search">
            <Search size={18} />

            <input
              type="text"
              placeholder="Search member, phone or order..."
              value={search}
              onChange={(e) =>
                setSearch(e.target.value)
              }
              aria-label="Search orders"
            />
          </div>

          {/* STATUS FILTER */}

          <select
            className="admin-orders-filter-select"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
            aria-label="Filter orders by status"
          >
            <option value="all">All Status</option>

            <option value="pending">Pending</option>

            <option value="approved">Approved</option>

            <option value="completed">Completed</option>

            <option value="cancelled">Disapproved</option>

            <option value="rejected">Rejected</option>
          </select>

        </div>

      </div>

      {/* ORDER LIST */}

      <div className="admin-orders-list">

        {loading ? (
          <div className="admin-orders-empty">
            <ShoppingBag size={40} />

            <p>Loading member orders...</p>
          </div>
        ) : error ? (
          <div className="admin-orders-empty">
            <p>{error}</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="admin-orders-empty">
            <ShoppingBag size={45} strokeWidth={1.4} />

            <h3>
              {search.trim() || statusFilter !== "all"
                ? "No matching orders"
                : "No orders yet"}
            </h3>

            <p>
              {search.trim() || statusFilter !== "all"
                ? "Try changing your search or filter."
                : "Direct member orders will appear here."}
            </p>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const memberProfile = memberProfiles[order.memberId];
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

                    <OrderMemberAvatar
                      photo={memberProfile?.photo || ""}
                      name={memberName}
                    />

                    <div style={{ flex: "1 1 0", minWidth: 0 }}>
                      <h3 style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 9, rowGap: 3 }}>
                        <span style={{ maxWidth: "100%", overflowWrap: "anywhere" }}>
                          Order #{formatOrderId(order.id)}
                        </span>
                        <span
                          style={{
                            minWidth: 0,
                            maxWidth: "100%",
                            overflowWrap: "anywhere",
                            fontSize: "0.95em",
                            color: "var(--text-primary)",
                          }}
                        >
                          {memberName}
                        </span>
                      </h3>

                      <div className="admin-order-date" style={{ marginBottom: 5, minWidth: 0 }}>
                        <Phone size={14} style={{ flexShrink: 0 }} />
                        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                          {getPhoneLabel(order)}
                        </span>
                      </div>

                      <div className="admin-order-date">
                        <CalendarDays size={14} />
                        {formatDate(order.createdAt)}
                      </div>
                      {order.directOrder === true && (
  <div style={{
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginTop: 7
  }}>
    <span style={{
      display: "inline-flex",
      padding: "4px 8px",
      borderRadius: 999,
      background: "#fff0f6",
      color: "#a3155b",
      fontSize: 11,
      fontWeight: 700
    }}>
      DIRECT ORDER
    </span>

    <span style={{
      fontSize: 12,
      color: "#9b596f"
    }}>
      Original Leader: {
        memberProfiles[order.originalLeaderId]?.name ||
        order.originalLeaderId ||
        "Leader information unavailable"
      }
    </span>
  </div>
)}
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

      {/* Compact order action menu, outside scrolling containers. */}
      {role === "admin" && actionMenu && (() => {
        const order = filteredOrders.find(item => item.id === actionMenu.id);
        if (!order) return null;
        const allowed = allowedTransitions[order.status] || [];
        const style = {display:"flex",alignItems:"center",gap:8,width:"100%",textAlign:"left",border:0,background:"transparent",padding:10,cursor:"pointer",color:"#4a2c3a",font:"inherit"};
        const view = type => { setActionMenu(null); setViewInfo({id:order.id,type}); };
        return createPortal(<div onClick={e => e.stopPropagation()} style={{position:"fixed",left:actionMenu.left,top:actionMenu.top,width:"min(210px, calc(100vw - 16px))",boxSizing:"border-box",maxHeight:`calc(100vh - ${actionMenu.top + 8}px)`,overflowY:"auto",zIndex:10000,background:"white",border:"1px solid #f1d9e4",borderRadius:8,padding:4,boxShadow:"0 8px 24px #0002"}}>
          <button type="button" style={style} onClick={() => view("member")}><UserRound size={17}/> Member Information</button>
          <button type="button" style={style} onClick={() => view("details")}><Eye size={17}/> View Order Details</button>
          <button type="button" style={style} disabled={phonesLoading} onClick={() => downloadOrderPdf(order)}><Printer size={17}/> Print / Download PDF</button>
          {allowed.includes("approved") && <button type="button" style={{...style,color:"#397749"}} disabled={updating || syncingRanks || !!confirmAction} onClick={() => openConfirmAction(order,"approved")}><CheckCircle2 size={17}/> Approve Order</button>}
          {allowed.includes("completed") && <button type="button" style={{...style,color:"#397749"}} disabled={updating || syncingRanks || !!confirmAction} onClick={() => openConfirmAction(order,"completed")}><PackageCheck size={17}/> Complete Order</button>}
          {allowed.includes("cancelled") && <button type="button" style={{...style,color:"#b91c1c"}} disabled={updating || syncingRanks || !!confirmAction} onClick={() => openConfirmAction(order,"cancelled")}><XCircle size={17}/> Disapprove Order</button>}
          <button type="button" style={{...style,color:"#b91c1c",opacity:canDeleteOrder(order)?1:0.45,cursor:canDeleteOrder(order)?"pointer":"not-allowed"}} title={canDeleteOrder(order)?"Permanently delete order":"Completed orders are protected to preserve sales and ranks"} disabled={!canDeleteOrder(order) || updating || syncingRanks || !!confirmAction} onClick={() => openConfirmAction(order,"delete")}><Trash2 size={17}/> Delete Order</button>
        </div>, document.body);
      })()}
      {role === "admin" && viewInfo && createPortal(
        <div className="admin-order-modal-overlay" onClick={() => setViewInfo(null)}>
          <div className="admin-order-modal" role="dialog" aria-modal="true" aria-labelledby="order-view-title" onClick={e => e.stopPropagation()}
            style={{width:"min(720px, 94vw)",maxWidth:"720px",maxHeight:"90vh",overflowY:"auto",boxSizing:"border-box"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12}}>
              <h2 id="order-view-title">{viewInfo.type === "member" ? "Member Information" : "Order Details"}</h2>
              <button type="button" autoFocus aria-label="Close details" onClick={() => setViewInfo(null)} style={{background:"transparent",border:0,cursor:"pointer",color:"inherit"}}><X size={22}/></button>
            </div>
            {viewedOrder ? <>
              <p>Order #{formatOrderId(viewedOrder.id)} · {statusLabels[viewedOrder.status] || "Unknown"}</p>
              <div style={{
  display: "grid",
  gap: 8,
  margin: "12px 0",
  padding: 12,
  borderRadius: 10,
  background: "#fff8fb",
  border: "1px solid #f0dce5"
}}>
  <div>
    <strong>Order type:</strong>{" "}
    {viewedOrder.directOrder === true
      ? "Direct Order to Admin"
      : viewedOrder.leaderId
        ? "Team Leader Order"
        : "Regular Admin Order"}
  </div>

  {viewedOrder.directOrder === true && (
    <div>
      <strong>Original Team Leader:</strong>{" "}
      {memberProfiles[viewedOrder.originalLeaderId]?.name ||
        "Leader information unavailable"}
    </div>
  )}
</div>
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
                    <p style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                      <Phone size={14} style={{ flexShrink: 0 }} />
                      <span style={{ marginBottom: 0, fontSize: "inherit" }}>
                        Phone: {getPhoneLabel(viewedOrder)}
                      </span>
                    </p>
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

                          {(viewedOrder.items || []).map(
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
              {viewInfo.type === "details" && (
                <>
                  {viewedOrder.directOrder === true && (
                    <div style={{
                      display: "grid",
                      gap: 8,
                      margin: "12px 0",
                      padding: 12,
                      borderRadius: 10,
                      background: "#fff0f6",
                      border: "1px solid #f0cddd",
                      color: "#6f2949"
                    }}>
                      <div>
                        <strong>Direct Order Reason:</strong>{" "}
                        {getDirectOrderReason(viewedOrder.directOrderReason)}
                      </div>
                      <div>
                        <strong>Member Note:</strong>{" "}
                        {viewedOrder.directOrderNote?.trim() || "No additional note"}
                      </div>
                    </div>
                  )}
                  <p><strong>Total: {formatPrice(viewedOrder.totalPrice)}</strong> · {viewedOrder.totalQuantity || 0} items</p>
                </>
              )}
            </> : <p>This order is no longer available.</p>}
            <div className="admin-order-modal-buttons"><button type="button" className="admin-order-back-btn" onClick={() => setViewInfo(null)}>Close</button></div>
          </div>
        </div>, document.body
      )}

      {/* LIST FOOTER */}

      {!loading && !error && (
        <div className="admin-orders-list-footer">
          Showing {filteredOrders.length} of{" "}
          {orders.length} orders
        </div>
      )}

      {/* =================================
          CONFIRMATION MODAL
      ================================= */}

      {confirmAction && (
        <div
          className="admin-order-modal-overlay"
          onClick={closeConfirmAction}
        >

          <div
            className="admin-order-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-order-modal-title"
            onClick={(e) => e.stopPropagation()}
          >

            <div
              className={`admin-order-modal-icon ${confirmAction.newStatus === "delete" ? "cancelled" : confirmAction.newStatus}`}
            >
              {confirmAction.newStatus === "delete" ? (
                <Trash2 size={32} />
              ) : confirmAction.newStatus === "cancelled" ? (
                <XCircle size={32} />
              ) : confirmAction.newStatus === "completed" ? (
                <PackageCheck size={32} />
              ) : (
                <CheckCircle2 size={32} />
              )}
            </div>

            <h2 id="admin-order-modal-title">
              {actionLabels[confirmAction.newStatus]}
            </h2>

            <p>
              Are you sure you want to{" "}
              {confirmAction.newStatus === "delete"
                ? "permanently delete"
                : confirmAction.newStatus === "approved"
                ? "approve"
                : confirmAction.newStatus === "completed"
                ? "complete"
                : "disapprove"}{" "}
              this order?
            </p>

            <div className="admin-order-modal-summary">

              <div>
                <span>Order ID</span>

                <strong>
                  #
                  {formatOrderId(confirmAction.orderId)}
                </strong>
              </div>

              <div>
                <span>Member</span>

                <strong>
                  {confirmAction.memberName}
                </strong>
              </div>

              <div>
                <span>Total Price</span>

                <strong>
                  {formatPrice(
                    confirmAction.totalPrice
                  )}
                </strong>
              </div>

              <div>
                <span>{confirmAction.newStatus === "delete" ? "Action" : "New Status"}</span>

                <strong
                  className={`admin-order-status ${confirmAction.newStatus === "delete" ? "cancelled" : confirmAction.newStatus}`}
                >
                  {confirmAction.newStatus === "delete" ? "Permanent deletion" : statusLabels[confirmAction.newStatus]}
                </strong>
              </div>

            </div>

            <p className="admin-order-modal-note">
              {
                actionDescriptions[
                  confirmAction.newStatus
                ]
              }
            </p>

            {actionError && (
              <div
                className="admin-order-action-error"
                role="alert"
              >
                {actionError}
              </div>
            )}

            <div className="admin-order-modal-buttons">

              <button
                type="button"
                className="admin-order-back-btn"
                onClick={closeConfirmAction}
                disabled={updating || syncingRanks}
              >
                Go Back
              </button>

              <button
                type="button"
                className={`admin-order-confirm-btn ${confirmAction.newStatus === "delete" ? "cancelled" : confirmAction.newStatus}`}
                onClick={handleUpdateStatus}
                disabled={updating || syncingRanks}
              >
                {confirmAction.newStatus === "delete"
                  ? (updating ? "Deleting..." : "Delete Order")
                  : (updating ? "Updating..." : "Confirm")}
              </button>

            </div>

          </div>

        </div>
      )}

    </div>
  );
}