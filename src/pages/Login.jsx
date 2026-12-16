import { useState, useRef } from "react";
import { Navigate } from "react-router-dom";
import { signInWithEmailAndPassword, sendPasswordResetEmail } from "firebase/auth";
import { Eye, EyeOff } from "lucide-react";
import { auth } from "../firebase";
import { useAuth } from "../context/AuthContext";
import "../styles/login.css";

export default function Login() {
  const { user, role, loading, authError } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [forgot, setForgot] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [notice, setNotice] = useState("");
  const busy = useRef(false);

  const changeMode = (next) => {
    if (busy.current) return;
    if (next) setResetEmail(email.trim());
    setForgot(next);
    setPassword("");
    setShowPassword(false);
    setError("");
    setNotice("");
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setError("");
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      switch (err.code) {
        case "auth/invalid-credential":
        case "auth/user-not-found":
        case "auth/wrong-password":
          setError("Invalid email or password."); break;
        case "auth/too-many-requests":
          setError("Too many attempts. Please try again later."); break;
        case "auth/network-request-failed":
          setError("Please check your internet connection."); break;
        case "auth/user-disabled":
          setError("This account has been disabled."); break;
        default:
          setError("Unable to login. Please try again.");
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const address = resetEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError("Please enter a valid email address.");
      return;
    }
    const message = "If an eligible account exists for this email, a password reset link will be sent. Please check your inbox and spam folder.";
    busy.current = true;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await sendPasswordResetEmail(auth, address);
      setNotice(message);
    } catch (err) {
      switch (err.code) {
        case "auth/user-not-found":
        case "auth/user-disabled":
          setNotice(message); break;
        case "auth/invalid-email":
          setError("Please enter a valid email address."); break;
        case "auth/too-many-requests":
          setError("Too many requests. Please try again later."); break;
        case "auth/network-request-failed":
          setError("Please check your internet connection."); break;
        default:
          setError("Unable to request a password reset. Please try again later.");
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  if (loading) return <div className="loading-screen">Checking your account...</div>;
  if (user && role) {
    return <Navigate to={role === "admin" ? "/admin/dashboard" : "/member/dashboard"} replace />;
  }

  const linkStyle = { background: "none", border: 0, padding: "10px 0", color: "#b80961", font: "inherit", fontSize: 14, fontWeight: 600, cursor: submitting ? "wait" : "pointer", textDecoration: "underline" };

  return (
    <div className="login-page">
      <div className="login-brand-panel" />
      <div className="login-form-panel">
        <div className="login-card">
          <img className="login-logo" src="/lynlou-logo.png" alt="Lynlou Skin Essentials" />
          <div className="login-brand-subtitle">Your journey to a more vibrant<br />You starts here!</div>
          <div className="login-divider" />
          <h1>{forgot ? "Forgot Password" : "Welcome Back"}</h1>
          <p className="login-description">{forgot ? "Enter your registered email to receive a secure password reset link." : "Sign in to access your account."}</p>
          {forgot ? (
            <form onSubmit={handleReset}>
              {error && <div className="login-error" role="alert">{error}</div>}
              {notice && <p role="status" style={{color:"#23613e", background:"#f1faf3", border:"1px solid #b7d8bd", padding:12, borderRadius:8, fontSize:14, lineHeight:1.5}}>{notice}</p>}
              <div className="login-form-group">
                <label htmlFor="reset-email">Registered Email Address</label>
                <input id="reset-email" type="email" placeholder="Enter your registered email" value={resetEmail} onChange={e=>{setResetEmail(e.target.value);setNotice("");setError("");}} autoComplete="email" required disabled={submitting} />
              </div>
              <button type="submit" className="login-btn" disabled={submitting || !!notice}>{submitting ? "Sending..." : notice ? "Request Submitted" : "Send Reset Link"}</button>
              <div style={{textAlign:"center",marginTop:8}}><button type="button" style={linkStyle} disabled={submitting} onClick={()=>changeMode(false)}>Back to Login</button></div>
            </form>
          ) : (
            <form onSubmit={handleLogin}>
              {(error || authError) && <div className="login-error" role="alert">{error || authError}</div>}
              <div className="login-form-group">
                <label htmlFor="email">Email Address</label>
                <input id="email" type="email" placeholder="Enter your email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" required disabled={submitting} />
              </div>
              <div className="login-form-group">
                <label htmlFor="password">Password</label>
                <div className="password-wrapper">
                  <input id="password" type={showPassword ? "text" : "password"} placeholder="Enter your password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required disabled={submitting} />
                  <button type="button" className="password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={()=>setShowPassword(v=>!v)}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
                </div>
              </div>
              <button
  type="submit"
  className="login-btn"
  disabled={submitting}
>
  {submitting ? "Signing in..." : "Sign In"}
</button>

<div className="forgot-password-container">
  <button
    type="button"
    style={linkStyle}
    disabled={submitting}
    onClick={() => changeMode(true)}
  >
    Forgot Password?
  </button>
</div>
            </form>
          )}
          <div className="login-footer">© {new Date().getFullYear()} Lynlou Skin Essentials. All rights reserved.</div>
        </div>
      </div>
    </div>
  );
}
