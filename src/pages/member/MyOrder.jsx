import { useState, useEffect } from "react";

import {
  collection,
  query,
  where,
  onSnapshot,
} from "firebase/firestore";

import {
  ShoppingBag,
  Package,
  PackageCheck,
  Clock,
  CheckCircle2,
  Search,
  ChevronDown,
  ChevronUp,
  CalendarDays,
} from "lucide-react";

import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/myOrder.css";
import { useMemberStock, MemberStockPanel } from "../../utils/memberStock";

const formatPrice = (price) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(price || 0);

const formatDate = (timestamp) => {
  if (!timestamp) return "Processing date...";

  return timestamp.toDate().toLocaleString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  });
};

const directOrderReasons = {
  leader_inactive: "Team leader is inactive",
  leader_sick: "Team leader is sick",
  leader_away: "Team leader is away / unavailable",
  insufficient_stock: "Team leader has insufficient stock",
};

const getDirectOrderReason = (reason) =>
  directOrderReasons[reason] || reason || "No reason provided";

export default function MyOrder() {
  const { user, role } = useAuth();
  const stock = useMemberStock(user?.uid, role);

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [expandedOrders, setExpandedOrders] = useState({});

  // LOAD CURRENT MEMBER'S ORDERS ONLY
  useEffect(() => {
    setOrders([]);
    setExpandedOrders({});
    setError("");

    if (!user?.uid || role !== "member") {
      setLoading(false);
      return;
    }

    setLoading(true);

    const ordersQuery = query(
      collection(db, "orders"),
      where("memberId", "==", user.uid)
    );

    const unsubscribe = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const orderList = snapshot.docs.map((document) => ({
          ...document.data(),
          id: document.id,
        }));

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
          "Unable to load your orders. Please check your access."
        );

        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid, role]);

  // ORDER SUMMARY COUNTS
  const totalOrders = orders.length;

  const pendingOrders = orders.filter(
    (order) => order.status === "pending"
  ).length;

  const approvedOrders = orders.filter(
    (order) => order.status === "approved"
  ).length;

  const completedOrders = orders.filter(
    (order) => order.status === "completed"
  ).length;

  const summaryCards = [
    {
      title: "Total Orders",
      value: totalOrders,
      icon: ShoppingBag,
      type: "all",
    },
    {
      title: "Pending",
      value: pendingOrders,
      icon: Clock,
      type: "pending",
    },
    {
      title: "Approved",
      value: approvedOrders,
      icon: CheckCircle2,
      type: "approved",
    },
    {
      title: "Completed",
      value: completedOrders,
      icon: PackageCheck,
      type: "completed",
    },
  ];

  // SEARCH AND FILTER ORDERS
  const filteredOrders = orders.filter((order) => {
    const keyword = search.trim().toLowerCase();

    const matchesSearch =
      order.id.toLowerCase().includes(keyword) ||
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

  // EXPAND OR COLLAPSE ORDER DETAILS
  const toggleOrder = (orderId) => {
    setExpandedOrders((previous) => ({
      ...previous,
      [orderId]: !previous[orderId],
    }));
  };

  // STATUS LABEL
  const getStatusLabel = (status) => {
    switch (status) {
      case "pending":
        return "Pending";

      case "approved":
        return "Approved";

      case "completed":
        return "Completed";

      case "rejected":
        return "Rejected";

      case "cancelled":
        return "Cancelled";

      default:
        return "Unknown";
    }
  };

  return (
    <div className="my-order-page">
      {/* PAGE HEADER */}
      <div className="my-order-page-header">
        <h1 className="page-title">
          My Order
        </h1>

        <p>
          View and track your Lynlou Skin Essentials
          orders.
        </p>
      </div>

      <MemberStockPanel stock={stock}/>

      {/* SUMMARY CARDS */}
      <div className="my-order-summary">
        {summaryCards.map((card) => {
          const Icon = card.icon;

          return (
            <button
              type="button"
              className={`my-order-summary-card ${
                statusFilter === card.type ? "selected" : ""
              }`}
              key={card.title}
              onClick={() => setStatusFilter(card.type)}
              aria-pressed={statusFilter === card.type}
            >
              <div
                className={`my-order-summary-icon ${card.type}`}
              >
                <Icon size={25} />
              </div>

              <div>
                <p>{card.title}</p>

                <h2>
                  {loading ? "—" : card.value}
                </h2>
              </div>
            </button>
          );
        })}
      </div>

      {/* ORDER LIST HEADER */}
      <div className="my-order-list-header">
        <div>
          <h2>Order History</h2>
          <p>View your submitted orders.</p>
        </div>

        <div className="my-order-filters">
          {/* SEARCH */}
          <div className="my-order-search">
            <Search size={18} />

            <input
              type="text"
              placeholder="Search order or product..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search orders"
            />
          </div>

          {/* STATUS FILTER */}
          <select
            className="my-order-status-filter"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
            aria-label="Filter order status"
          >
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {/* ORDER LIST */}
      <div className="my-order-list">
        {loading ? (
          <div className="my-order-empty">
            <ShoppingBag size={40} />
            <p>Loading your orders...</p>
          </div>
        ) : error ? (
          <div className="my-order-empty">
            <p>{error}</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="my-order-empty">
            <ShoppingBag size={45} strokeWidth={1.4} />

            <h3>
              {search.trim() || statusFilter !== "all"
                ? "No matching orders"
                : "No orders yet"}
            </h3>

            <p>
              {search.trim() || statusFilter !== "all"
                ? "Try changing your search or status filter."
                : "Your orders will appear here after placing an order."}
            </p>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const isExpanded =
              expandedOrders[order.id];

            return (
              <div
                className="my-order-card"
                key={order.id}
              >
                {/* ORDER CARD HEADER */}
                <button
                  type="button"
                  className="my-order-card-header"
                  onClick={() => toggleOrder(order.id)}
                  aria-expanded={!!isExpanded}
                >
                  <div className="my-order-card-title">
                    <div className="my-order-card-icon">
                      <ShoppingBag size={24} />
                    </div>

                    <div>
                      <h3>
                        Order #
                        {order.id
                          .slice(0, 8)
                          .toUpperCase()}
                      </h3>

                      {/* Keep the member-facing card mark simple. */}
                      {order.directOrder === true && (
                        <span
                          style={{
                            display: "inline-flex",
                            padding: "4px 8px",
                            borderRadius: 999,
                            background: "#fff0f6",
                            color: "#a3155b",
                            fontSize: 11,
                            fontWeight: 700,
                            marginTop: 5,
                          }}
                        >
                          DIRECT ORDER
                        </span>
                      )}

                      <div className="my-order-date">
                        <CalendarDays size={13} />
                        {formatDate(order.createdAt)}
                      </div>
                    </div>
                  </div>

                  <div className="my-order-card-actions">
                    <span
                      className={`my-order-status ${order.status}`}
                    >
                      {getStatusLabel(order.status)}
                    </span>

                    <span className="my-order-expand">
                      {isExpanded ? (
                        <ChevronUp size={20} />
                      ) : (
                        <ChevronDown size={20} />
                      )}
                    </span>
                  </div>
                </button>

                {/* ORDER PRODUCT DETAILS */}
                {isExpanded && (
                  <div className="my-order-card-body">
                    {order.directOrder === true && (
                      <div
                        style={{
                          display: "grid",
                          gap: 6,
                          marginBottom: 16,
                          padding: 12,
                          borderRadius: 10,
                          background: "#fff8fb",
                          border: "1px solid #f0dce5",
                        }}
                      >
                        <strong
                          style={{
                            color: "#a3155b",
                            fontSize: 13,
                          }}
                        >
                          Direct Order Information
                        </strong>

                        <p style={{ margin: 0, fontSize: 13 }}>
                          <strong>Reason:</strong>{" "}
                          {getDirectOrderReason(order.directOrderReason)}
                        </p>

                        {order.directOrderNote && (
                          <p style={{ margin: 0, fontSize: 13 }}>
                            <strong>Note:</strong>{" "}
                            {order.directOrderNote}
                          </p>
                        )}
                      </div>
                    )}

                    <h4 className="my-order-items-title">
                      Ordered Products
                    </h4>

                    <div className="my-order-table-wrapper">
                      <table className="my-order-table">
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
                                  <div className="my-order-product-name">
                                    <div className="my-order-product-icon">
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

                                <td>{item.quantity}</td>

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
                  </div>
                )}

                {/* ORDER CARD FOOTER */}
                <div className="my-order-card-footer">
                  <div className="my-order-total-items">
                    <Package size={17} />

                    <span>
                      {order.totalQuantity || 0} items
                    </span>
                  </div>

                  <div className="my-order-total-price">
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

      {/* LIST FOOTER */}
      {!loading && !error && (
        <div className="my-order-list-footer">
          Showing {filteredOrders.length} of{" "}
          {orders.length} orders
        </div>
      )}
    </div>
  );
}
