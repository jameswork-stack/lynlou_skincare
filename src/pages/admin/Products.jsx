import { useState, useEffect, useRef } from "react";

import {
  collection,
  doc,
  runTransaction,
  onSnapshot,
  serverTimestamp,
  deleteDoc,
  updateDoc,
} from "firebase/firestore";

import {
  Plus,
  Package,
  PackagePlus,
  Search,
  X,
  CheckCircle2,
  MoreVertical,
  Pencil,
  Trash2,
  Camera,
} from "lucide-react";

import { createPortal } from "react-dom";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";

import "../../styles/products.css";

// Resize locally and encode a small JPEG data URL; no Firebase Storage.
async function compressProductPhoto(file) {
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
    const scale = 256 / Math.max(image.naturalWidth, image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 256, 256);
    ctx.drawImage(image, (256-w)/2, (256-h)/2, w, h);
    for (const quality of [0.85, 0.7, 0.5, 0.3]) {
      const result = canvas.toDataURL("image/jpeg", quality);
      if (result.startsWith("data:image/jpeg;base64,") && result.length <= 120000) return result;
    }
    throw new Error("Photo is too large after compression. Try another photo.");
  } finally { URL.revokeObjectURL(url); }
}
const safePhoto = value => typeof value === "string" && value.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";


const initialForm = {
  productName: "",
  details: "",
  price: "",
  reseller: "",
  dealerTier2: "",
  dealerTier1: "",
  distributor: "",
};

const DISCOUNT_FIELDS = [
  ["reseller", "Reseller"],
  ["dealerTier2", "Dealer Tier 2"],
  ["dealerTier1", "Dealer Tier 1"],
  ["distributor", "Distributor"],
];

const cents = (n) => Math.round(Number(n) * 100);
const discountAmount = (product, key) => {
  const base = cents(product.price);
  const value = Number(product.discounts?.[key] ?? 0);
  return (product.discountType === "peso"
    ? Math.min(base, Math.max(0, cents(value)))
    : base - Math.round(base * (100 - Math.min(100, Math.max(0, value))) / 100)) / 100;
};

const normalizeName = (name) =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

export default function Products() {
  const { role } = useAuth();

  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const [form, setForm] = useState(initialForm);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", key);
    };
  }, [menu]);

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const photoInput = useRef(null);
  const [photoNotice, setPhotoNotice] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const editedPhoto = safePhoto(products.find(p => p.id === editing?.id)?.productPhoto);
  const uploadProductPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editing || role !== "admin" || savingRef.current) return;
    savingRef.current = true;
    setSaving(true); setPhotoUploading(true); setError(""); setPhotoNotice("");
    try {
      const productPhoto = await compressProductPhoto(file);
      await updateDoc(doc(db, "products", editing.id), { productPhoto, updatedAt: serverTimestamp() });
      setPhotoNotice("Product picture saved. Other form changes still require Save Changes.");
    } catch (err) {
      console.error("Product photo upload:", err);
      setError(err.code === "permission-denied" ? "Permission denied. Update your product Firestore rules." : err.message || "Unable to upload product picture.");
    } finally {
      savingRef.current = false; setSaving(false); setPhotoUploading(false);
    }
  };

  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [success, setSuccess] = useState("");

  // LOAD PRODUCTS FROM FIRESTORE

  useEffect(() => {
    if (role !== "admin") {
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

        productList.sort(
          (a, b) =>
            (b.createdAt?.seconds || 0) -
            (a.createdAt?.seconds || 0)
        );

        setProducts(productList);
        setLoading(false);
        setListError("");
      },
      (err) => {
        console.error("Product loading error:", err);

        setListError(
          "Unable to load products. Please check your access."
        );

        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [role]);

  // HANDLE FORM INPUT

  const handleChange = (e) => {
    const { name, value } = e.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));

    setError("");
  };

  // OPEN ADD PRODUCT FORM

  const openForm = () => {
    setPhotoNotice("");
    setEditing(null);
    setMenu(null);
    setForm(initialForm);
    setError("");
    setSuccess("");
    setShowForm(true);
  };

  // CLOSE ADD PRODUCT FORM

  const closeForm = () => {
    if (savingRef.current) return;

    setShowForm(false);
    setForm(initialForm);
    setError("");
  };

  const openEdit = (product) => {
    setPhotoNotice("");
    setMenu(null);
    setEditing(product);
    setError("");
    setSuccess("");
    setForm({ productName: product.productName, details: product.details || "", price: String(product.price),
      ...Object.fromEntries(DISCOUNT_FIELDS.map(([key]) => [key, String(discountAmount(product, key))])) });
    setShowForm(true);
  };

  const handleDelete = async (product) => {
    setMenu(null);
    if (role !== "admin" || savingRef.current) return;
    if (!window.confirm(`Delete ${product.productName}? Existing order records will remain, but this product will no longer count toward future rank targets.`)) return;
    savingRef.current = true;
    setSaving(true);
    setSuccess("");
    setError("");
    try {
      await deleteDoc(doc(db, "products", product.id));
      setSuccess(`${product.productName} was deleted.`);
    } catch (err) {
      console.error(err);
      setError("Unable to delete product. Check your permissions and connection.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // SAVE PRODUCT

  const handleSaveProduct = async (e) => {
    e.preventDefault();

    if (savingRef.current) return;

    setError("");
    setSuccess("");

    if (role !== "admin") {
      setError("Only administrators can manage products.");
      return;
    }

    const productName = form.productName
      .trim()
      .replace(/\s+/g, " ");

    const details = form.details.trim();
    const price = Number(form.price);

    // VALIDATION

    if (!productName || form.price.trim() === "") {
      setError("Please enter the product name and price.");
      return;
    }

    if (!Number.isFinite(price) || price < 0 || price > 10000000) {
      setError("Please enter a valid product price from 0 to 10,000,000.");
      return;
    }

    if (productName.length > 150) {
      setError("Product name is too long.");
      return;
    }

    if (details.length > 2000) {
      setError("Product details are too long.");
      return;
    }

    const discounts = Object.fromEntries(DISCOUNT_FIELDS.map(([key]) => [key, Number(form[key] || 0)]));
    if (Object.values(discounts).some(value => !Number.isFinite(value) || value < 0 || value > price || Math.abs(value * 100 - cents(value)) > 0.00001)) {
      setError("Peso discounts must be between zero and the regular price, with at most two decimal places.");
      return;
    }
    const normalizedName = normalizeName(productName);

    // CHECK DUPLICATE PRODUCTS

    const productExists = products.some(
      (product) =>
        product.id !== editing?.id && normalizeName(product.productName || "") === normalizedName
    );

    if (productExists) {
      setError("This product already exists.");
      return;
    }

    savingRef.current = true;
    setSaving(true);

    try {
      // Keep existing IDs on edit; new products receive unique IDs so deleted IDs are never reused.
      const productRef = editing ? doc(db, "products", editing.id) : doc(collection(db, "products"));
      const data = { productName, details, price: cents(price) / 100,
        discounts: Object.fromEntries(Object.entries(discounts).map(([key, value]) => [key, cents(value) / 100])),
        discountType: "peso" };
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(productRef);
        if (editing) {
          if (!snapshot.exists()) throw new Error("PRODUCT_MISSING");
          transaction.update(productRef, { ...data, updatedAt: serverTimestamp() });
        } else {
          if (snapshot.exists()) throw new Error("PRODUCT_EXISTS");
          transaction.set(productRef, { ...data, createdAt: serverTimestamp() });
        }
      });

      setForm(initialForm);
      setShowForm(false);
      setEditing(null);

      setSuccess(
        `${productName} was successfully ${editing ? "updated" : "added"}.`
      );
    } catch (err) {
      console.error("Product saving error:", err);

      if (err.message === "PRODUCT_EXISTS") {
        setError("This product already exists.");
      } else if (err.message === "PRODUCT_NAME_TOO_LONG") {
        setError("Please use a shorter product name.");
      } else if (err.code === "permission-denied") {
        setError("Permission denied. Please check Firestore rules.");
      } else if (err.code === "unavailable") {
        setError("Please check your internet connection.");
      } else {
        setError("Unable to save product. Please try again.");
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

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

  // FORMAT PRICE

  const formatPrice = (price) => {
    return new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
    }).format(price || 0);
  };

  return (
    <div className="products-page">

      {/* PAGE HEADER */}

      <div className="products-page-header">
        <div>
          <h1 className="page-title">
            Products
          </h1>

          <p className="products-page-description">
            Manage your Lynlou Skin Essentials products.
          </p>
        </div>

        <button
          className="add-product-btn"
          onClick={openForm}
          disabled={saving}
        >
          <Plus size={20} />
          Add Product
        </button>
      </div>

      {/* SUCCESS MESSAGE */}

      {success && (
        <div className="product-success" role="status">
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

      {!showForm && error && <div className="product-form-error" role="alert">{error}</div>}

      {/* TOTAL PRODUCTS */}

      <div className="products-summary">
        <div className="products-total-card">
          <div className="products-total-icon">
            <Package size={27} />
          </div>

          <div>
            <p>Total Products</p>
            <h2>{products.length}</h2>
          </div>
        </div>
      </div>

      {/* PRODUCT LIST */}

      <div className="product-list-card">

        <div className="product-list-header">
          <div>
            <h2>Product List</h2>

            <p>View all registered skincare products.</p>
          </div>

          <div className="product-search">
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

        {/* PRODUCT TABLE */}

        <div className="product-table-wrapper">
          <table className="product-table">

            <thead>
              <tr>
                <th>No.</th>
                <th>Product Name</th>
                <th>Product Details</th>
                <th>Price</th>
                {DISCOUNT_FIELDS.map(([key, label]) => <th key={key}>{label}</th>)}
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="9" className="product-empty">
                    Loading products...
                  </td>
                </tr>
              ) : listError ? (
                <tr>
                  <td colSpan="9" className="product-empty">
                    {listError}
                  </td>
                </tr>
              ) : filteredProducts.length > 0 ? (
                filteredProducts.map((product, index) => (
                  <tr key={product.id}>

                    <td>{index + 1}</td>

                    <td>
                      <div className="product-name-cell">
                        <div className="product-item-icon" style={{overflow:"hidden",flexShrink:0,padding:0}}>
                          {safePhoto(product.productPhoto) ? <img src={safePhoto(product.productPhoto)} alt="" loading="lazy" style={{width:"100%",height:"100%",objectFit:"contain",display:"block"}}/> : <Package size={20} />}
                        </div>

                        <span>{product.productName}</span>
                      </div>
                    </td>

                    <td className="product-details-cell">
                      {product.details || "—"}
                    </td>

                    <td>
                      <span className="product-price">
                        {formatPrice(product.price)}
                      </span>
                    </td>
                    {DISCOUNT_FIELDS.map(([key]) => (
                      <td key={key}>
                        <strong>−{formatPrice(discountAmount(product, key))}</strong>
                        <div>{formatPrice((cents(product.price) - cents(discountAmount(product, key))) / 100)}</div>
                      </td>
                    ))}
                    <td><button type="button" aria-label={`Actions for ${product.productName}`} aria-expanded={menu?.product.id === product.id} disabled={saving} onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMenu(menu?.product.id === product.id ? null : { product, left: Math.max(8, Math.min(rect.right - 150, window.innerWidth - 158)), top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 100)) });
                    }} style={{ background: "transparent", border: 0, cursor: "pointer", padding: 8 }}><MoreVertical size={20} /></button></td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="9" className="product-empty">
                    {search.trim()
                      ? "No matching products found."
                      : "No products registered yet."}
                  </td>
                </tr>
              )}
            </tbody>

          </table>
        </div>

        <div className="product-list-footer">
          Showing {filteredProducts.length} of{" "}
          {products.length} products
        </div>
      </div>

      {menu && createPortal(<div style={{ position: "fixed", left: menu.left, top: menu.top, width: 150, zIndex: 3000, background: "white", border: "1px solid #f1d9e4", borderRadius: 8, boxShadow: "0 6px 20px #0002", padding: 4 }} onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => openEdit(menu.product)} style={{ display: "flex", gap: 8, alignItems: "center", width: "100%", border: 0, background: "white", padding: 10, cursor: "pointer" }}><Pencil size={16} /> Edit</button>
        <button type="button" onClick={() => handleDelete(menu.product)} style={{ display: "flex", gap: 8, alignItems: "center", width: "100%", border: 0, background: "white", color: "#b85c7a", padding: 10, cursor: "pointer" }}><Trash2 size={16} /> Delete</button>
      </div>, document.body)}

      {/* ADD PRODUCT MODAL */}

      {showForm && (
        <div
          className="product-modal-overlay"
          onClick={closeForm}
        >
          <div
            className="product-modal"
            style={{ maxHeight: "90vh", overflowY: "auto" }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-product-title"
            onClick={(e) => e.stopPropagation()}
          >

            {/* MODAL HEADER */}

            <div className="product-modal-header">
              <div className="product-modal-title">

                <div className="product-modal-icon">
                  <PackagePlus size={25} />
                </div>

                <div>
                  <h2 id="add-product-title">
                    {editing ? "Edit Product" : "Add New Product"}
                  </h2>

                  <p>Enter your product information.</p>
                </div>

              </div>

              <button
                className="product-close-btn"
                onClick={closeForm}
                disabled={saving}
                aria-label="Close form"
              >
                <X size={23} />
              </button>
            </div>

            {/* PRODUCT FORM */}

            <form onSubmit={handleSaveProduct}>

              {error && (
                <div className="product-form-error" role="alert">
                  {error}
                </div>
              )}

              {editing && <div className="product-form-group" style={{display:"grid",justifyItems:"center",gap:10,padding:16,border:"1px solid var(--border,#f1d9e4)",borderRadius:12}}>
                <label htmlFor="product-photo">Product Picture</label>
                <div style={{width:112,height:112,borderRadius:14,background:"#fff8fb",border:"1px solid #e8d3a2",display:"grid",placeItems:"center",overflow:"hidden"}}>
                  {editedPhoto ? <img src={editedPhoto} alt="Current product" style={{width:"100%",height:"100%",objectFit:"contain"}}/> : <Package size={40}/>}
                </div>
                <input id="product-photo" type="file" accept="image/*" ref={photoInput} onChange={uploadProductPhoto} hidden disabled={saving} style={{display:"none"}}/>
                <button type="button" className="product-save-btn" disabled={saving} onClick={()=>photoInput.current?.click()}><Camera size={18}/> {photoUploading ? "Uploading..." : "Attach Product Picture"}</button>
                <small className="product-input-hint">Automatically compresses and saves the photo after selection.</small>
                {photoNotice && <small role="status" style={{color:"#397749"}}>{photoNotice}</small>}
              </div>}

              {/* PRODUCT NAME */}

              <div className="product-form-group">
                <label htmlFor="product-name">
                  Product Name <span>*</span>
                </label>

                <input
                  id="product-name"
                  type="text"
                  name="productName"
                  placeholder="Enter product name"
                  value={form.productName}
                  onChange={handleChange}
                  maxLength={150}
                  disabled={saving}
                  required
                />
              </div>

              {/* PRODUCT DETAILS */}

              <div className="product-form-group">
                <label htmlFor="product-details">
                  Product Details
                </label>

                <textarea
                  id="product-details"
                  name="details"
                  placeholder="Enter product description..."
                  value={form.details}
                  onChange={handleChange}
                  rows={4}
                  maxLength={2000}
                  disabled={saving}
                />
              </div>

              {/* PRODUCT PRICE */}

              <div className="product-form-group">
                <label htmlFor="product-price">
                  Price <span>*</span>
                </label>

                <div className="product-price-input">
                  <span className="peso-symbol">₱</span>

                  <input
                    id="product-price"
                    type="number"
                    name="price"
                     max="10000000"
                    placeholder="0.00"
                    value={form.price}
                    onChange={handleChange}
                    min="0"
                    step="0.01"
                    disabled={saving}
                    required
                  />
                </div>

                <small className="product-input-hint">
                  Enter the selling price in Philippine pesos.
                </small>
              </div>

              <h3 style={{ margin: "12px 0", color: "var(--primary-dark)" }}>Rank Discounts (₱)</h3>
              <small className="product-input-hint">Leave blank for ₱0. No Rank members pay the regular price.</small>
              {DISCOUNT_FIELDS.map(([key, label]) => (
                <div className="product-form-group" key={key}>
                  <label htmlFor={`discount-${key}`}>{label} Discount (₱)</label>
                  <input id={`discount-${key}`} type="number" name={key} min="0" max={Math.max(0, Number(form.price) || 0)} step="0.01"
                    placeholder="0" value={form[key]} onChange={handleChange} disabled={saving} />
                  <small className="product-input-hint">
                    Final price: {formatPrice(Math.max(0, cents(Number(form.price) || 0) - cents(Number(form[key]) || 0)) / 100)}
                  </small>
                </div>
              ))}

              {/* FORM BUTTONS */}

              <div className="product-modal-footer">

                <button
                  type="button"
                  className="product-cancel-btn"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="product-save-btn"
                  disabled={saving}
                >
                  <Plus size={18} />

                  {saving ? "Saving..." : editing ? "Save Changes" : "Save Product"}
                </button>

              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}