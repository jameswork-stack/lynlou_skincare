import { useState, useEffect, useRef } from "react";

import {
  collection,
  doc,
  onSnapshot,
  addDoc,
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
    return onSnapshot(doc(db, "users", user.uid), (snapshot) => {
      if (!snapshot.exists() || snapshot.data().role !== "member") {
        setRankError("Member profile unavailable.");
        setRankProfile(null);
        return;
      }
      setRankError("");
      setRankProfile({ uid: user.uid, rank: snapshot.data().rank || "No Rank", name: snapshot.data().name || "" });
    }, (err) => {
      console.error("Rank loading error:", err);
      setRankProfile(null);
      setRankError("Unable to load member rank.");
    });
  }, [user?.uid, role]);
  const [cart, setCart] = useState([]);

  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const [cartError, setCartError] = useState("");
  const [success, setSuccess] = useState("");

  const [showConfirm, setShowConfirm] = useState(false);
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

      const orderRef = await addDoc(
        collection(db, "orders"),
        {
          memberId: user.uid,
          memberName: rankProfile?.name || "",
          memberEmail: user.email || "",

          items: orderItems,

          totalQuantity: totalQuantity,
          totalPrice: totalPrice,
          totalCents: totalCents,

          status: "pending",
          createdAt: serverTimestamp(),
        }
      );

      setCart([]);
      setShowConfirm(false);

      setSuccess(
        `Order placed successfully! Order #${orderRef.id.slice(
          0,
          8
        ).toUpperCase()}`
      );
    } catch (err) {
      console.error("Order saving error:", err);

      setShowConfirm(false);

      if (err.code === "permission-denied") {
        setCartError(
          "Unable to place order. Product prices may have changed " +
          "or your account does not have permission."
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
                    <Package size={45} strokeWidth={1.4} />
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
                          <div style={{ fontSize: "12px" }}>{formatPrice(discountFor(product, memberRank))} OFF · {memberRank}</div>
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
                        <Package size={21} />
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

            <div className="order-summary-row"><span>Rank Discount Savings</span><span>−{formatPrice(savings)}</span></div>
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

            <div className="order-confirm-summary">

              <div className="order-summary-row">
                <span>Member</span>
                <strong>{rankProfile?.name || user?.email}</strong>
              </div>

              <div className="order-summary-row">
                <span>Total Items</span>
                <strong>{totalQuantity}</strong>
              </div>

              <div className="order-summary-row"><span>Rank</span><strong>{memberRank}</strong></div>
              <div className="order-summary-row"><span>Discount Savings</span><strong>{formatPrice(savings)}</strong></div>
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
                disabled={ordering || !rankReady}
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