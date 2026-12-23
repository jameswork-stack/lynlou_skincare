import { useState, useEffect, useRef } from "react";

import {
  collection,
  doc,
  onSnapshot,
  getDoc,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";

import {
  Package,
  ShoppingCart,
  ShoppingBag,
  Search,
  Plus,
  Minus,
  Trash2,
  X,
  CheckCircle2,
} from "lucide-react";

import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/placeOrder.css";

const MAX_PRODUCTS = 8;
const MAX_QUANTITY = 999;

const formatPrice = (price) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(price);

const toCents = (price) => Math.round(Number(price) * 100);

const RANK_KEYS = {
  Reseller: "reseller",
  "Dealer Tier 2": "dealerTier2",
  "Dealer Tier 1": "dealerTier1",
  Distributor: "distributor",
};
const discountFor = (product, rank) => {
  const value = product?.discounts?.[RANK_KEYS[rank]];
  if (product?.discountType === "peso") return Number.isFinite(value) && value >= 0 ? Math.min(toCents(product.price), toCents(value)) / 100 : 0;
  return Number.isInteger(value) && value >= 0 && value <= 100 ? (toCents(product.price) - Math.round(toCents(product.price) * (100 - value) / 100)) / 100 : 0;
};
const discountedCents = (product, rank) => Math.max(0, toCents(product.price) - toCents(discountFor(product, rank)));

// Display the compressed JPEG saved by the administrator in Firestore.
function ProductPhoto({ photo, name, size = 45 }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const valid = typeof photo === "string" && photo.length <= 120000 &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo);
  return valid && failedPhoto !== photo ? (
    <img src={photo} alt={name || "Product"} loading="lazy" decoding="async"
      onError={() => setFailedPhoto(photo)}
      style={{ width: "100%", height: "100%", minHeight: 0, minWidth: 0, objectFit: "contain", display: "block", borderRadius: "inherit" }} />
  ) : <Package size={size} strokeWidth={1.4} />;
}

export default function PlaceOrder() {
  const { user, role, profile } = useAuth();

  const [products, setProducts] = useState([]);
  const [rankProfile, setRankProfile] = useState(null);
  const [rankError, setRankError] = useState("");
  const rankReady = rankProfile?.uid === user?.uid && !!user?.uid && !rankError;
  const memberRank = rankReady ? rankProfile.rank : "No Rank";
  useEffect(() => {
    setRankProfile(null);
    setRankError("");
    setCart([]);
    setShowConfirm(false);
    if (!user?.uid || role !== "member") return;
    let active = true;
    const unsubscribe = onSnapshot(doc(db, "users", user.uid), async (snapshot) => {
      if (!snapshot.exists() || snapshot.data().role !== "member" || snapshot.data().blocked === true) {
        setRankError("Member profile unavailable or account blocked.");
        setRankProfile(null);
        return;
      }
      try {
        const memberData = snapshot.data();
        // ManageMember.jsx adds inviterId and inviteRequestId when an
        // invitation is approved. A direct admin-created leader has neither.
        // Therefore an approved invitation marker on this member identifies
        // Level 2+; do not require the leader to have their own inviterId.
        let memberLevel = 0;
        let memberLevelLabel = "Leader";
        const directLeaderId = memberData.inviterId || null;
        if (directLeaderId) {
          const leaderSnapshot = await getDoc(doc(db, "users", directLeaderId));
          const leaderData = leaderSnapshot.exists() ? leaderSnapshot.data() : null;
          const hasApprovedInvitation =
            typeof memberData.inviteRequestId === "string" &&
            memberData.inviteRequestId.trim().length > 0;
          memberLevel = hasApprovedInvitation && leaderData?.role === "member" ? 2 : 1;
          memberLevelLabel = memberLevel >= 2 ? "Level 2+" : "Level 1";
        }
        if (!active) return;
        setRankError("");
        setRankProfile({
          uid: user.uid,
          rank: memberData.rank ?? "No Rank",
          name: memberData.name || "",
          leaderId: memberData.inviterId || null,
          memberLevel,
          memberLevelLabel,
        });
      } catch (err) {
        console.error("Member hierarchy loading error:", err);
        if (active) {
          setRankProfile(null);
          setRankError("Unable to load member level. Please try again.");
        }
      }
    }, (err) => {
      console.error("Rank loading error:", err);
      setRankProfile(null);
      setRankError("Unable to load member rank.");
    });
    return () => { active = false; unsubscribe(); };
  }, [user?.uid, role]);
  const [cart, setCart] = useState([]);

  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const [cartError, setCartError] = useState("");
  const [success, setSuccess] = useState("");

  const [showConfirm, setShowConfirm] = useState(false);
  const [directOrder, setDirectOrder] = useState(false);
  const [directOrderReason, setDirectOrderReason] = useState("");
  const [directOrderNote, setDirectOrderNote] = useState("");
  const [ordering, setOrdering] = useState(false);

  const orderingRef = useRef(false);

  // LOAD PRODUCTS FROM FIRESTORE

  useEffect(() => {
    if (role !== "member") {
      setProducts([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const unsubscribe = onSnapshot(
      collection(db, "products"),
      (snapshot) => {
        const productList = snapshot.docs.map((document) => ({
          ...document.data(),
          id: document.id,
        }));

        productList.sort((a, b) =>
          (a.productName || "").localeCompare(
            b.productName || ""
          )
        );

        setProducts(productList);
        setLoading(false);
        setError("");
      },
      (err) => {
        console.error("Product loading error:", err);

        setError(
          "Unable to load products. Please check your connection."
        );

        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [role]);

  // SEARCH PRODUCTS

  const filteredProducts = products.filter((product) => {
    const keyword = search.trim().toLowerCase();

    return (
      (product.productName || "")
        .toLowerCase()
        .includes(keyword) ||
      (product.details || "")
        .toLowerCase()
        .includes(keyword)
    );
  });

  // ADD TO CART

  const handleAddToCart = (product) => {
    if (orderingRef.current) return;

    setSuccess("");
    setCartError("");

    const existingItem = cart.find(
      (item) => item.productId === product.id
    );

    if (existingItem) {
      if (existingItem.quantity >= MAX_QUANTITY) {
        setCartError("Maximum quantity reached.");
        return;
      }
    } else if (cart.length >= MAX_PRODUCTS) {
      setCartError(
        `You can order up to ${MAX_PRODUCTS} different products at a time.`
      );
      return;
    }

    setCart((previous) => {
      const existing = previous.find(
        (item) => item.productId === product.id
      );

      if (existing) {
        return previous.map((item) =>
          item.productId === product.id
            ? {
                ...item,
                quantity: Math.min(
                  item.quantity + 1,
                  MAX_QUANTITY
                ),
              }
            : item
        );
      }

      if (previous.length >= MAX_PRODUCTS) {
        return previous;
      }

      return [
        ...previous,
        {
          productId: product.id,
          quantity: 1,
        },
      ];
    });
  };

  // INCREASE PRODUCT QUANTITY

  const increaseQuantity = (productId) => {
    if (orderingRef.current) return;

    setCart((previous) =>
      previous.map((item) =>
        item.productId === productId
          ? {
              ...item,
              quantity: Math.min(
                item.quantity + 1,
                MAX_QUANTITY
              ),
            }
          : item
      )
    );
  };

  // DECREASE PRODUCT QUANTITY

  const decreaseQuantity = (productId) => {
    if (orderingRef.current) return;

    setCartError("");

    setCart((previous) =>
      previous
        .map((item) =>
          item.productId === productId
            ? {
                ...item,
                quantity: item.quantity - 1,
              }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  // REMOVE PRODUCT FROM CART

  const removeFromCart = (productId) => {
    if (orderingRef.current) return;

    setCartError("");

    setCart((previous) =>
      previous.filter(
        (item) => item.productId !== productId
      )
    );
  };

  // CLEAR CART

  const clearCart = () => {
    if (orderingRef.current) return;

    setCart([]);
    setCartError("");
  };

  // GET CURRENT PRODUCT INFORMATION
  // Always use the latest Firestore product prices.

  const cartItems = cart.map((item) => {
    const product = products.find(
      (product) => product.id === item.productId
    );

    const available =
      !!product &&
      typeof product.price === "number" &&
      Number.isFinite(product.price) &&
      product.price >= 0;

    const originalCents = available ? toCents(product.price) : 0;
    const discount = available ? discountFor(product, memberRank) : 0;
    const unitPriceCents = available ? discountedCents(product, memberRank) : 0;

    return {
      productId: item.productId,
      productName: product?.productName || "Unavailable Product",
      productPhoto: product?.productPhoto,
      quantity: item.quantity,
      unitPriceCents,
      originalCents,
      discount,
      price: unitPriceCents / 100,
      subtotal: (unitPriceCents * item.quantity) / 100,
      available,
    };
  });

  // TOTAL QUANTITY AND PRICE

  const totalQuantity = cartItems.reduce(
    (total, item) => total + item.quantity,
    0
  );

  const totalCents = cartItems.reduce(
    (total, item) =>
      total + item.unitPriceCents * item.quantity,
    0
  );

  const totalPrice = totalCents / 100;
  const originalTotalCents = cartItems.reduce((sum, item) => sum + item.originalCents * item.quantity, 0);
  const savings = (originalTotalCents - totalCents) / 100;

  const hasUnavailableProducts = cartItems.some(
    (item) => !item.available
  );

  // OPEN ORDER CONFIRMATION

  const handleOrderNow = () => {
    setCartError("");
    setDirectOrder(false);
    setDirectOrderReason("");
    setDirectOrderNote("");

    if (!user || role !== "member") {
      setCartError("Please login using a member account.");
      return;
    }

    if (cartItems.length === 0) {
      setCartError("Your cart is empty.");
      return;
    }

    if (!rankReady || loading || error || hasUnavailableProducts) {
      setCartError(
        "Some products are unavailable. Please review your cart."
      );
      return;
    }

    setShowConfirm(true);
  };

  // SAVE ORDER TO FIRESTORE

  const handleConfirmOrder = async () => {
    if (orderingRef.current) return;

    setCartError("");
    setSuccess("");

    if (!user || role !== "member") {
      setCartError("Please login using a member account.");
      setShowConfirm(false);
      return;
    }

    if (
      cartItems.length === 0 ||
      !rankReady ||
      loading ||
      error ||
      hasUnavailableProducts
    ) {
      setCartError("Please review your cart before ordering.");
      setShowConfirm(false);
      return;
    }
    if (directOrder && (Number(rankProfile?.memberLevel) < 2 || !rankProfile?.leaderId)) {
      setCartError("Direct-to-admin ordering is available only to Level 2 members or higher who have a team leader.");
      setShowConfirm(false);
      return;
    }
    if (directOrder && !["leader_inactive", "leader_sick", "leader_away", "insufficient_stock"].includes(directOrderReason)) {
      setCartError("Please select a valid reason for requesting a direct admin order.");
      return;
    }
    if (directOrderNote.trim().length > 500) {
      setCartError("Your note must be 500 characters or fewer.");
      return;
    }

    orderingRef.current = true;
    setOrdering(true);

    try {
      const orderItems = cartItems.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        price: item.price,
        unitPriceCents: item.unitPriceCents,
        quantity: item.quantity,
        subtotal: item.subtotal,
      }));

      // Allocate a shared number and save the complete order atomically.
      const counterRef = doc(db, "counters", "orders");
      const orderId = await runTransaction(db, async transaction => {
        const counter = await transaction.get(counterRef);
        // A missing counter starts at zero. Existing malformed counters are never reset.
        const lastNumber = counter.exists() ? counter.data().lastNumber : 0;
        if (!Number.isSafeInteger(lastNumber) || lastNumber < 0 || lastNumber >= Number.MAX_SAFE_INTEGER) {
          throw new Error("ORDER_COUNTER_INVALID");
        }
        const nextNumber = lastNumber + 1;
        const id = `LSE${String(nextNumber).padStart(4, "0")}`;
        const orderRef = doc(db, "orders", id);
        transaction.set(counterRef, {
          lastNumber: nextNumber,
          lastOrderId: id,
          updatedAt: serverTimestamp(),
        });
        transaction.set(orderRef, {
          memberId: user.uid,
          memberName: rankProfile?.name || "",
          memberEmail: user.email || "",
          rank: memberRank,
          memberLevel: Number.isInteger(rankProfile?.memberLevel) ? rankProfile.memberLevel : 0,
          memberLevelLabel: rankProfile?.memberLevelLabel || "Leader",
          directOrder: !!directOrder,
          directOrderReason: directOrder ? directOrderReason : "",
          directOrderNote: directOrder ? directOrderNote.trim() : "",
          originalLeaderId: directOrder ? rankProfile.leaderId : null,
          leaderId: directOrder ? null : rankProfile.leaderId,
          items: orderItems,
          totalQuantity,
          totalPrice,
          totalCents,
          status: "pending",
          createdAt: serverTimestamp(),
        });
        for (let i = 0; i < orderItems.length; i += 3) {
          const lines = orderItems.slice(i, i + 3);
          transaction.set(doc(orderRef, "validation", String(i)), {
            quantity: lines.reduce((sum, item) => sum + item.quantity, 0),
            cents: lines.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0),
          });
        }
        return id;
      });
      setCart([]);
      setShowConfirm(false);
      setDirectOrder(false);
      setDirectOrderReason("");
      setDirectOrderNote("");
      setSuccess(`Order placed successfully! Order #${orderId}${directOrder ? " submitted directly to the administrator for review" : ""}.`);
    } catch (err) {
      console.error("Order saving error:", err);

      setShowConfirm(false);

      if (err.message === "ORDER_COUNTER_INVALID") {
        setCartError("The existing counters/orders lastNumber must be a non-negative integer below the maximum safe integer. Ask the administrator to correct it without resetting existing order numbers.");
      } else if (err.code === "permission-denied") {
        setCartError(
          "Checkout rejected by Firestore. Verify the new rules are published. " +
          "Check the browser console for the original Firebase error."
        );
      } else {
        setCartError(
          "Unable to place your order. Please check your connection."
        );
      }
    } finally {
      orderingRef.current = false;
      setOrdering(false);
    }
  };

  return (
    <div className="place-order-page">

      {/* PAGE HEADER */}

      <div className="place-order-header">
        <h1 className="page-title">
          Place Order
        </h1>

        <p>
          Discover and shop your favorite Lynlou Skin
          Essentials products.
        </p>
        <p><strong>Current rank: {rankError || (rankReady ? memberRank : "Loading...")}</strong></p>
      </div>

      {/* SUCCESS MESSAGE */}

      {success && (
        <div className="place-order-success" role="status">
          <CheckCircle2 size={22} />

          <span>{success}</span>

          <button
            onClick={() => setSuccess("")}
            aria-label="Dismiss message"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {/* PRODUCTS AND CART LAYOUT */}

      <div className="place-order-layout">

        {/* LEFT SIDE: PRODUCTS */}

        <section className="order-products-section">

          <div className="order-products-header">
            <div>
              <h2>Our Products</h2>

              <p>{products.length} available products</p>
            </div>

            <div className="order-product-search">
              <Search size={18} />

              <input
                type="text"
                placeholder="Search products..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search products"
              />
            </div>
          </div>

          {loading ? (
            <div className="order-products-empty">
              Loading products...
            </div>
          ) : error ? (
            <div className="order-products-empty">
              {error}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="order-products-empty">
              <Package size={40} />

              <p>
                {search.trim()
                  ? "No matching products found."
                  : "No products available yet."}
              </p>
            </div>
          ) : (
            <div className="order-product-grid">

              {filteredProducts.map((product) => (
                <div
                  className="order-product-card"
                  key={product.id}
                >

                  {/* PRODUCT ICON */}

                  <div className="order-product-image">
                    <ProductPhoto photo={product.productPhoto} name={product.productName} />
                  </div>

                  {/* PRODUCT INFORMATION */}

                  <div className="order-product-content">
                    <h3>{product.productName}</h3>

                    <p>
                      {product.details ||
                        "Lynlou Skin Essentials product."}
                    </p>

                    <div className="order-product-price">
                      {rankReady && discountFor(product, memberRank) > 0 ? (
                        <>
                          <del style={{ color: "var(--text-secondary)", fontSize: "0.8em" }}>{formatPrice(product.price)}</del>{" → "}
                          <strong>{formatPrice(discountedCents(product, memberRank) / 100)}</strong>
                          <div style={{ fontSize: "12px" }}>Profit: {formatPrice(discountFor(product, memberRank))} · {memberRank}</div>
                        </>
                      ) : formatPrice(product.price)}
                    </div>

                    <button
                      className="order-add-cart-btn"
                      onClick={() => handleAddToCart(product)}
                      disabled={ordering || !rankReady}
                    >
                      <ShoppingCart size={17} />

                      Add to Cart
                    </button>
                  </div>

                </div>
              ))}

            </div>
          )}
        </section>

        {/* RIGHT SIDE: SHOPPING CART */}

        <aside className="order-cart-section">

          <div className="order-cart-header">
            <div className="order-cart-title">
              <ShoppingBag size={23} />

              <h2>My Cart</h2>
            </div>

            <span className="order-cart-count">
              {totalQuantity} items
            </span>
          </div>

          {/* CART ITEMS */}

          <div className="order-cart-body">

            {cartItems.length === 0 ? (
              <div className="order-cart-empty">
                <ShoppingCart
                  size={46}
                  strokeWidth={1.3}
                />

                <h3>Your cart is empty</h3>

                <p>Add your favorite products to get started.</p>
              </div>
            ) : (
              <>

                <div className="order-cart-clear">
                  <button
                    onClick={clearCart}
                    disabled={ordering}
                  >
                    <Trash2 size={14} />
                    Clear Cart
                  </button>
                </div>

                {cartItems.map((item) => (
                  <div
                    className="order-cart-item"
                    key={item.productId}
                  >

                    <div className="order-cart-item-top">

                      <div className="order-cart-item-icon">
                        <ProductPhoto photo={item.productPhoto} name={item.productName} size={21} />
                      </div>

                      <div className="order-cart-item-info">
                        <h4>{item.productName}</h4>

                        <p>
                          {item.available ? (
                            <>{item.discount > 0 && <><del>{formatPrice(item.originalCents / 100)}</del>{" → "}</>}{formatPrice(item.price)} each</>
                          ) : "Product unavailable"}
                        </p>
                      </div>

                      <button
                        className="order-remove-item"
                        onClick={() =>
                          removeFromCart(item.productId)
                        }
                        disabled={ordering}
                        aria-label={`Remove ${item.productName}`}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>

                    <div className="order-cart-item-bottom">

                      {/* QUANTITY CONTROL */}

                      <div className="order-quantity-control">

                        <button
                          onClick={() =>
                            decreaseQuantity(item.productId)
                          }
                          disabled={ordering}
                          aria-label="Decrease quantity"
                        >
                          <Minus size={15} />
                        </button>

                        <span>{item.quantity}</span>

                        <button
                          onClick={() =>
                            increaseQuantity(item.productId)
                          }
                          disabled={
                            ordering ||
                            item.quantity >= MAX_QUANTITY ||
                            !item.available
                          }
                          aria-label="Increase quantity"
                        >
                          <Plus size={15} />
                        </button>

                      </div>

                      {/* ITEM SUBTOTAL */}

                      <strong className="order-item-subtotal">
                        {formatPrice(item.subtotal)}
                      </strong>

                    </div>

                  </div>
                ))}

              </>
            )}

          </div>

          {/* CART TOTAL */}

          <div className="order-cart-footer">

            {cartError && (
              <div className="order-cart-error" role="alert">
                {cartError}
              </div>
            )}

            {hasUnavailableProducts && (
              <div className="order-cart-error">
                Remove unavailable products before ordering.
              </div>
            )}

            <div className="order-summary-row">
              <span>Total Items</span>
              <span>{totalQuantity}</span>
            </div>

            <div className="order-summary-row">
              <span>Original Subtotal</span>
              <span>{formatPrice(originalTotalCents / 100)}</span>
            </div>

            <div className="order-summary-row"><span>Rank Total Profit</span><span>{formatPrice(savings)}</span></div>
            <div className="order-total-row">
              <span>Total Price</span>

              <strong>
                {formatPrice(totalPrice)}
              </strong>
            </div>

            <button
              className="order-now-btn"
              onClick={handleOrderNow}
              disabled={
                cartItems.length === 0 ||
                ordering ||
                loading ||
                !!error ||
                !rankReady ||
                hasUnavailableProducts
              }
            >
              <ShoppingBag size={19} />

              Order Now
            </button>

          </div>

        </aside>

      </div>

      {/* ORDER CONFIRMATION MODAL */}

      {showConfirm && (
        <div
          className="order-modal-overlay"
          onClick={() => {
            if (!orderingRef.current) {
              setShowConfirm(false);
            }
          }}
        >
          <div
            className="order-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-order-title"
            onClick={(e) => e.stopPropagation()}
          >

            <div className="order-confirm-icon">
              <ShoppingBag size={30} />
            </div>

            <h2 id="confirm-order-title">
              Confirm Your Order
            </h2>

            <p>
              Are you sure you want to place this order?
            </p>

            {Number(rankProfile?.memberLevel) >= 2 && rankProfile?.leaderId && (
              <div style={{ margin: "14px 0", padding: 14, border: "1px solid #ead6df", borderRadius: 12, background: "#fff9fc", textAlign: "left" }}>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 10, fontWeight: 700, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={directOrder}
                    onChange={(event) => {
                      setDirectOrder(event.target.checked);
                      setDirectOrderReason("");
                      setDirectOrderNote("");
                    }}
                    disabled={ordering}
                    style={{ marginTop: 3 }}
                  />
                  <span>Request Direct Order to Admin</span>
                </label>
                <p style={{ margin: "7px 0 10px", fontSize: 13, color: "#765c68" }}>
                  Available for Level 2 members and higher only. Use this when your team leader cannot fulfill the order.
                </p>
                {directOrder && (
                  <div style={{ display: "grid", gap: 10 }}>
                    <label style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}>
                      Reason for direct order
                      <select value={directOrderReason} onChange={(event) => setDirectOrderReason(event.target.value)} required disabled={ordering}
                        style={{ width: "100%", padding: 10, border: "1px solid #dec5d1", borderRadius: 8, background: "#fff" }}>
                        <option value="">Choose a valid reason</option>
                        <option value="leader_inactive">Team leader is inactive</option>
                        <option value="leader_sick">Team leader is sick</option>
                        <option value="leader_away">Team leader is away / unavailable</option>
                        <option value="insufficient_stock">Team leader has insufficient stock</option>
                      </select>
                    </label>
                    <label style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}>
                      Additional note (optional)
                      <textarea value={directOrderNote} onChange={(event) => setDirectOrderNote(event.target.value)} maxLength={500} rows={3}
                        placeholder="Explain why the order needs to go directly to the administrator..."
                        disabled={ordering}
                        style={{ width: "100%", boxSizing: "border-box", padding: 10, border: "1px solid #dec5d1", borderRadius: 8, resize: "vertical" }} />
                    </label>
                    <small style={{ color: "#8b536c" }}>The administrator will verify this request. Invalid or unsupported reasons may be disapproved.</small>
                  </div>
                )}
              </div>
            )}

            <div className="order-confirm-summary">

              <div className="order-summary-row">
                <span>Member</span>
                <strong>{rankProfile?.name || user?.email}</strong>
              </div>

              <div className="order-summary-row">
                <span>Total Items</span>
                <strong>{totalQuantity}</strong>
              </div>

              <div className="order-summary-row"><span>Rank / Member Level</span><strong>{memberRank} · {rankProfile?.memberLevelLabel || "—"}</strong></div>
              <div className="order-summary-row"><span>Order recipient</span><strong>{directOrder ? "Administrator (Direct Order)" : rankProfile?.leaderId ? "Your Team Leader" : "Administrator"}</strong></div>
              <div className="order-summary-row"><span>Rank Total Profit</span><strong>{formatPrice(savings)}</strong></div>
              <div className="order-total-row">
                <span>Total Price</span>

                <strong>
                  {formatPrice(totalPrice)}
                </strong>
              </div>

            </div>

            <div className="order-confirm-buttons">

              <button
                className="order-cancel-btn"
                onClick={() => setShowConfirm(false)}
                disabled={ordering}
              >
                Cancel
              </button>

              <button
                className="order-confirm-btn"
                onClick={handleConfirmOrder}
                disabled={ordering || !rankReady || (directOrder && !directOrderReason)}
              >
                {ordering
                  ? "Placing Order..."
                  : "Confirm Order"}
              </button>

            </div>

          </div>
        </div>
      )}

    </div>
  );
}