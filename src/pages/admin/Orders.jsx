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
  Package,
  PackageCheck,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  ChevronDown,
  ChevronUp,
  CalendarDays,
  UserRound,
  Phone,
  X,
} from "lucide-react";

import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/orders.css";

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

const statusLabels = {
  pending: "Pending",
  approved: "Approved",
  completed: "Completed",
  cancelled: "Cancelled",
  rejected: "Rejected",
};

const allowedTransitions = {
  pending: ["approved", "cancelled"],
  approved: ["completed", "cancelled"],
};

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
  const eligible = RANK_TARGETS.reduce((level, target, index) =>
    productIds.every(id => (quantities.get(id) || 0) >= target) ? index + 1 : level, 0);
  const memberRef = doc(db, "users", memberId);
  let promoted = null;
  // Each transaction advances one rank, matching existing security rules.
  for (let i = 0; i < RANK_TARGETS.length && eligible > 0; i++) {
    const next = await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(memberRef);
      if (!snapshot.exists() || snapshot.data().role !== "member") return null;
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

  const [orders, setOrders] = useState([]);
  const [memberPhones, setMemberPhones] = useState({});
  const [phonesLoading, setPhonesLoading] = useState(true);
  const [phonesError, setPhonesError] = useState(false);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [expandedOrders, setExpandedOrders] =
    useState({});

  const [confirmAction, setConfirmAction] =
    useState(null);

  const [updating, setUpdating] = useState(false);
  const updatingRef = useRef(false);

  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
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
      const [products, completed] = await Promise.all([
        getDocsFromServer(collection(db, "products")),
        getDocsFromServer(query(collection(db, "orders"), where("status", "==", "completed"))),
      ]);
      const productIds = products.docs.map(d => d.id);
      const groups = new Map();
      completed.docs.forEach(d => {
        const order = d.data();
        if (typeof order.memberId !== "string" || !order.memberId) return;
        if (!groups.has(order.memberId)) groups.set(order.memberId, []);
        groups.get(order.memberId).push(order);
      });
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

  // LOAD MEMBER CONTACT INFORMATION FROM FIRESTORE
  useEffect(() => {
    setMemberPhones({});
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
        snapshot.docs.forEach((member) => {
          const data = member.data();
          if (data.role === "member") {
            phones[member.id] = typeof data.phoneNumber === "string"
              ? data.phoneNumber.trim()
              : "";
          }
        });
        setMemberPhones(phones);
        setPhonesLoading(false);
        setPhonesError(false);
      },
      (err) => {
        console.error("Member phone loading error:", err);
        setMemberPhones({});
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

  // =================================
  // SUMMARY CARDS
  // =================================

  const summaryCards = [
    {
      title: "Total Orders",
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
      title: "Cancelled",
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

  const toggleOrder = (orderId) => {
    setExpandedOrders((previous) => ({
      ...previous,
      [orderId]: !previous[orderId],
    }));
  };

  // =================================
  // OPEN CONFIRMATION MODAL
  // =================================

  const openConfirmAction = (order, newStatus) => {
    if (updatingRef.current || rankSyncRef.current) return;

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

        // CHECK IF ORDER STATUS HAS ALREADY CHANGED

        if (orderData.status !== currentStatus) {
          throw new Error("ORDER_STATUS_CHANGED");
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
        `Order #${orderId
          .slice(0, 8)
          .toUpperCase()} was successfully ${newStatus}.` + (promotedRank ? ` Member promoted to ${promotedRank}!` : "")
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
          "Unable to update the order. Please try again."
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
    cancelled: "Cancel Order",
  };

  const actionDescriptions = {
    approved: "This order will be marked as approved.",
    completed: "This order will be marked as completed.",
    cancelled:
      "This order will be cancelled and cannot be restored from this page.",
  };

  return (
    <div className="admin-orders-page">

      {/* PAGE HEADER */}

      <div className="admin-orders-header">
        <h1 className="page-title">Orders</h1>

        <p>
          Manage all orders from Lynlou Skin Essentials
          members.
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

      {/* SUMMARY CARDS */}

      <div className="admin-orders-summary">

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

          <p>View and manage all submitted orders.</p>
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

            <option value="cancelled">Cancelled</option>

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
                : "Member orders will appear here."}
            </p>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const isExpanded =
              expandedOrders[order.id];

            return (
              <div
                className="admin-order-card"
                key={order.id}
              >

                {/* ORDER HEADER */}

                <div className="admin-order-card-header">

                  <div className="admin-order-title">

                    <div className="admin-order-icon">
                      <ShoppingBag size={24} />
                    </div>

                    <div>
                      <h3>
                        Order #
                        {order.id
                          .slice(0, 8)
                          .toUpperCase()}
                      </h3>

                      <div className="admin-order-date">
                        <CalendarDays size={14} />

                        {formatDate(order.createdAt)}
                      </div>
                    </div>

                  </div>

                  <span
                    className={`admin-order-status ${order.status}`}
                  >
                    {statusLabels[order.status] ||
                      "Unknown"}
                  </span>

                </div>

                {/* MEMBER INFORMATION */}

                <div className="admin-order-member">

                  <div className="admin-order-member-icon">
                    <UserRound size={22} />
                  </div>

                  <div className="admin-order-member-info">
                    <span>Member Information</span>

                    <h4>
                      {order.memberName ||
                        "Unknown Member"}
                    </h4>

                    <p>{order.memberEmail}</p>
                    <p style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                      <Phone size={14} style={{ flexShrink: 0 }} />
                      <span style={{ marginBottom: 0, fontSize: "inherit" }}>
                        Phone: {getPhoneLabel(order)}
                      </span>
                    </p>
                  </div>

                </div>

                {/* VIEW ORDER DETAILS BUTTON */}

                <button
                  type="button"
                  className="admin-order-details-toggle"
                  onClick={() => toggleOrder(order.id)}
                  aria-expanded={!!isExpanded}
                >
                  <span>
                    {isExpanded
                      ? "Hide Order Details"
                      : "View Order Details"}
                  </span>

                  {isExpanded ? (
                    <ChevronUp size={19} />
                  ) : (
                    <ChevronDown size={19} />
                  )}
                </button>

                {/* ORDER PRODUCT LIST */}

                {isExpanded && (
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

                          {(order.items || []).map(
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

                      {order.approvedAt && (
                        <p>
                          <strong>Approved:</strong>{" "}
                          {formatDate(order.approvedAt)}
                        </p>
                      )}

                      {order.completedAt && (
                        <p>
                          <strong>Completed:</strong>{" "}
                          {formatDate(order.completedAt)}
                        </p>
                      )}

                      {order.cancelledAt && (
                        <p>
                          <strong>Cancelled:</strong>{" "}
                          {formatDate(order.cancelledAt)}
                        </p>
                      )}

                    </div>

                  </div>
                )}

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

                {/* ACTION BUTTONS */}

                {(order.status === "pending" ||
                  order.status === "approved") && (
                  <div className="admin-order-actions">

                    {/* CANCEL ORDER */}

                    <button
                      type="button"
                      className="admin-order-btn cancel"
                      disabled={updating || syncingRanks}
                      onClick={() =>
                        openConfirmAction(
                          order,
                          "cancelled"
                        )
                      }
                    >
                      <XCircle size={18} />

                      Cancel Order
                    </button>

                    {/* APPROVE ORDER */}

                    {order.status === "pending" && (
                      <button
                        type="button"
                        className="admin-order-btn approve"
                        disabled={updating || syncingRanks}
                        onClick={() =>
                          openConfirmAction(
                            order,
                            "approved"
                          )
                        }
                      >
                        <CheckCircle2 size={18} />

                        Approve Order
                      </button>
                    )}

                    {/* COMPLETE ORDER */}

                    {order.status === "approved" && (
                      <button
                        type="button"
                        className="admin-order-btn complete"
                        disabled={updating || syncingRanks}
                        onClick={() =>
                          openConfirmAction(
                            order,
                            "completed"
                          )
                        }
                      >
                        <PackageCheck size={18} />

                        Complete Order
                      </button>
                    )}

                  </div>
                )}

              </div>
            );
          })
        )}

      </div>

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
              className={`admin-order-modal-icon ${confirmAction.newStatus}`}
            >
              {confirmAction.newStatus === "cancelled" ? (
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
              {confirmAction.newStatus === "approved"
                ? "approve"
                : confirmAction.newStatus === "completed"
                ? "complete"
                : "cancel"}{" "}
              this order?
            </p>

            <div className="admin-order-modal-summary">

              <div>
                <span>Order ID</span>

                <strong>
                  #
                  {confirmAction.orderId
                    .slice(0, 8)
                    .toUpperCase()}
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
                <span>New Status</span>

                <strong
                  className={`admin-order-status ${confirmAction.newStatus}`}
                >
                  {statusLabels[confirmAction.newStatus]}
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
                className={`admin-order-confirm-btn ${confirmAction.newStatus}`}
                onClick={handleUpdateStatus}
                disabled={updating || syncingRanks}
              >
                {updating
                  ? "Updating..."
                  : "Confirm"}
              </button>

            </div>

          </div>

        </div>
      )}

    </div>
  );
}