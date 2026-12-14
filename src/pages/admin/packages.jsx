import { useEffect, useState, useRef } from "react";
import { collection, onSnapshot, addDoc, serverTimestamp, doc, updateDoc, deleteDoc } from "firebase/firestore";
import { Package, Plus, Search, X, Pencil, Trash2 } from "lucide-react";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import "../../styles/packages.css";

const emptyForm = () => ({ packageName: "", details: "", price: "", products: [] });
const money = value => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

export default function Packages() {
  const { user, role } = useAuth();
  const [products, setProducts] = useState([]);
  const [packages, setPackages] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [productsError, setProductsError] = useState("");
  const [listError, setListError] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    setProducts([]); setPackages([]);
    setProductsLoading(true); setPackagesLoading(true);
    setProductsError(""); setListError(""); setShowForm(false);
    if (!user?.uid || role !== "admin") return;
    const stopProducts = onSnapshot(collection(db, "products"), snap => {
      setProducts(snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => (a.productName || "").localeCompare(b.productName || "")));
      setProductsLoading(false); setProductsError("");
    }, err => { console.error(err); setProductsLoading(false); setProductsError("Unable to load products."); });
    const stopPackages = onSnapshot(collection(db, "packages"), snap => {
      setPackages(snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
      setPackagesLoading(false); setListError("");
    }, err => { console.error(err); setPackagesLoading(false); setListError("Unable to load packages. Check Firestore rules."); });
    return () => { stopProducts(); stopPackages(); };
  }, [user?.uid, role]);

  const openForm = item => {
    if (lock.current) return;
    setEditing(item || null);
    setForm(item ? { packageName: item.packageName, details: item.details, price: String(item.price), products: [...(item.products || [])] } : emptyForm());
    setError(""); setSuccess(""); setProductSearch(""); setShowForm(true);
  };
  const closeForm = () => { if (!lock.current) { setShowForm(false); setError(""); } };
  const toggleProduct = id => setForm(prev => ({ ...prev, products: prev.products.some(p => p.productId === id) ? prev.products.filter(p => p.productId !== id) : [...prev.products, { productId: id, quantity: 1 }] }));
  const setQuantity = (id, quantity) => setForm(prev => ({ ...prev, products: prev.products.map(p => p.productId === id ? { ...p, quantity } : p) }));
  const save = async e => {
    e.preventDefault();
    if (lock.current || role !== "admin" || !user?.uid) return;
    const packageName = form.packageName.trim(), details = form.details.trim(), price = Number(form.price);
    if (!packageName || packageName.length > 150 || details.length > 2000 || !form.price.trim() || !Number.isFinite(price) || price < 0 || price > 10000000 || !/^\d+(\.\d{1,2})?$/.test(form.price.trim())) return setError("Enter a valid name and manual price (up to two decimal places).");
    if (productsLoading || productsError || !form.products.length || form.products.length > 8) return setError("Select 1 to 8 available products.");
    const selected = form.products.map(p => ({ productId: p.productId, quantity: Number(p.quantity) }));
    if (selected.some(p => !products.some(product => product.id === p.productId) || !Number.isSafeInteger(p.quantity) || p.quantity < 1 || p.quantity > 999)) return setError("Remove unavailable products and enter quantities from 1 to 999.");
    lock.current = true; setBusy(true); setError("");
    try {
      const data = { packageName, details, price: Math.round(price * 100) / 100, products: selected };
      if (editing) await updateDoc(doc(db, "packages", editing.id), { ...data, updatedAt: serverTimestamp() });
      else await addDoc(collection(db, "packages"), { ...data, createdAt: serverTimestamp() });
      setShowForm(false); setSuccess(editing ? "Package updated." : "Package created.");
    } catch (err) { console.error(err); setError("Unable to save package. Check Firestore rules and your connection."); }
    finally { lock.current = false; setBusy(false); }
  };
  const remove = async item => {
    if (lock.current || role !== "admin" || !window.confirm(`Delete ${item.packageName}? Included products will not be deleted.`)) return;
    lock.current = true; setBusy(true); setSuccess(""); setError("");
    try { await deleteDoc(doc(db, "packages", item.id)); setSuccess("Package deleted."); }
    catch (err) { console.error(err); setError("Unable to delete package."); }
    finally { lock.current = false; setBusy(false); }
  };
  const nameOf = id => products.find(p => p.id === id)?.productName || (productsLoading || productsError ? "Product name unavailable" : "Deleted or unavailable product");
  const filtered = packages.filter(p => `${p.packageName} ${p.details || ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  if (role !== "admin") return <p>Administrator access required.</p>;
  return <div className="pk-page">
    <header className="pk-header"><div><h1>Packages</h1><p>Create product bundles with your own package price.</p></div><button className="pk-primary" disabled={busy} onClick={() => openForm(null)}><Plus size={19}/> Add Package</button></header>
    {success && <p className="pk-notice" role="status">{success}</p>}
    {!showForm && error && <p className="pk-error" role="alert">{error}</p>}
    <div className="pk-summary"><Package size={28}/><div>Total Packages<strong>{packagesLoading || listError ? "—" : packages.length}</strong></div></div>
    <section className="pk-panel"><div className="pk-header"><h2>Package List</h2><label className="pk-search"><Search size={18}/><input aria-label="Search packages" placeholder="Search packages..." value={search} onChange={e => setSearch(e.target.value)}/></label></div>
    {packagesLoading ? <p>Loading packages...</p> : listError ? <p role="alert">{listError}</p> : !filtered.length ? <p>{search ? "No matching packages." : "No packages yet."}</p> : <div className="pk-grid">{filtered.map(item => <article className="pk-item" key={item.id}><div className="pk-item-head"><Package size={25}/><h3>{item.packageName}</h3></div><p>{item.details || "No details provided."}</p><strong className="pk-price">{money(item.price)}</strong><h4>Included Products</h4><ul>{(item.products || []).map(p => <li key={p.productId}>{nameOf(p.productId)} <strong>× {p.quantity}</strong></li>)}</ul><div className="pk-actions"><button disabled={busy} onClick={() => openForm(item)}><Pencil size={16}/> Edit</button><button disabled={busy} onClick={() => remove(item)}><Trash2 size={16}/> Delete</button></div></article>)}</div>}
    </section>
    {showForm && <div className="pk-overlay" onClick={closeForm}><section className="pk-modal" role="dialog" aria-modal="true" aria-labelledby="pk-title" onClick={e => e.stopPropagation()}><div className="pk-header"><h2 id="pk-title">{editing ? "Edit Package" : "Add Package"}</h2><button type="button" aria-label="Close" disabled={busy} onClick={closeForm}><X/></button></div><form onSubmit={save}>
    {error && <p className="pk-error" role="alert">{error}</p>}
    <fieldset disabled={busy}><label>Package Name<input required maxLength={150} value={form.packageName} onChange={e => setForm(p => ({...p, packageName:e.target.value}))}/></label><label>Details<textarea rows={3} maxLength={2000} value={form.details} onChange={e => setForm(p => ({...p, details:e.target.value}))}/></label><label>Package Price (₱)<input required type="number" min="0" max="10000000" step="0.01" value={form.price} onChange={e => setForm(p => ({...p, price:e.target.value}))}/></label><p className="pk-hint">Manual price for the whole package. Individual product prices are not added.</p>
    <h3>Select Products ({form.products.length}/8)</h3><label className="pk-search"><Search size={18}/><input aria-label="Search products" placeholder="Search products..." value={productSearch} onChange={e => setProductSearch(e.target.value)}/></label>
    <div className="pk-picker">{productsLoading ? <p>Loading products...</p> : productsError ? <p role="alert">{productsError}</p> : products.filter(p => (p.productName || "").toLowerCase().includes(productSearch.trim().toLowerCase())).map(p => { const selected = form.products.some(x => x.productId === p.id); return <label className="pk-option" key={p.id}><input type="checkbox" checked={selected} disabled={!selected && form.products.length >= 8} onChange={() => toggleProduct(p.id)}/>{p.productName}</label>; })}{!productsLoading && !productsError && !products.length && <p>No products available.</p>}</div>
    {form.products.length > 0 && <div className="pk-selected"><h3>Selected Products</h3>{form.products.map(p => <div className="pk-selected-row" key={p.productId}><span>{nameOf(p.productId)}</span><input aria-label={`Quantity of ${nameOf(p.productId)}`} type="number" min="1" max="999" step="1" required value={p.quantity} onChange={e => setQuantity(p.productId,e.target.value)}/><button type="button" aria-label={`Remove ${nameOf(p.productId)}`} onClick={() => toggleProduct(p.productId)}><X size={18}/></button></div>)}</div>}
    </fieldset><div className="pk-actions"><button type="button" disabled={busy} onClick={closeForm}>Cancel</button><button className="pk-primary" type="submit" disabled={busy || productsLoading || !!productsError}>{busy ? "Saving..." : "Save Package"}</button></div></form></section></div>}
  </div>;
}
