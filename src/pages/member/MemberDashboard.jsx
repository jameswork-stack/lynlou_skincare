import { useState, useEffect } from "react";

import {
  collection,
  query,
  where,
  doc,
  onSnapshot,
} from "firebase/firestore";

import {
  ShoppingBag,
  Package,
  PackageCheck,
  Target,
  Medal,
  Trophy,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  X,
} from "lucide-react";

import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/memberDashboard.css";

const rankTargets = {
  "No Rank": { quantity: 5, next: "Reseller" },
  Reseller: { quantity: 10, next: "Dealer Tier 2" },
  "Dealer Tier 2": { quantity: 20, next: "Dealer Tier 1" },
  "Dealer Tier 1": { quantity: 100, next: "Distributor" },
  Distributor: { quantity: 100, next: null },
};

export default function MemberDashboard() {
  const { user, role, profile } = useAuth();

  const [products, setProducts] = useState([]);
  const [completedOrders, setCompletedOrders] = useState([]);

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
        if (snapshot.exists()) {
          setMemberRank(
            snapshot.data().rank ?? "No Rank"
          );
          setRankError("");
        } else {
          setRankError("Member profile not found.");
        }
        setRankLoading(false);
      },
      (error) => {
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

      <header className="md-hero">
        <div className="md-brand">
          <span>LYNLOU</span>
          <small>SKIN ESSENTIALS</small>
          <i aria-hidden="true" />
        </div>
        <div className="md-welcome">
          <div className="md-avatar" aria-hidden="true">
            {(profile?.name?.trim() || "Member").charAt(0).toUpperCase()}
          </div>
          <div className="md-welcome-info">
            <p>Welcome back,</p>
            <h1>{profile?.name || "Member"}</h1>
            <span className="md-rank-badge"><Medal size={19} />{rankLoading ? "Loading..." : rankError ? "Rank unavailable" : memberRank}</span>
            <small>Member Dashboard · Lynlou Skin Essentials</small>
          </div>
        </div>
      </header>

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