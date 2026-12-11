import { useState } from "react";
import { Navigate } from "react-router-dom";
import { signInWithEmailAndPassword } from "firebase/auth";

import {
  Eye,
  EyeOff,
  Flower2,
} from "lucide-react";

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

  const handleLogin = async (e) => {
    e.preventDefault();

    setError("");
    setSubmitting(true);

    try {
      await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
    } catch (err) {
      switch (err.code) {
        case "auth/invalid-credential":
        case "auth/user-not-found":
        case "auth/wrong-password":
          setError("Invalid email or password.");
          break;
        case "auth/too-many-requests":
          setError("Too many attempts. Please try again later.");
          break;
        case "auth/network-request-failed":
          setError("Please check your internet connection.");
          break;
        case "auth/user-disabled":
          setError("This account has been disabled.");
          break;
        default:
          setError("Unable to login. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="loading-screen">
        Checking your account...
      </div>
    );
  }

  if (user && role) {
    return (
      <Navigate
        to={
          role === "admin"
            ? "/admin/dashboard"
            : "/member/dashboard"
        }
        replace
      />
    );
  }

  return (
    <div className="login-page">
      <div className="login-brand-panel">
        <div className="login-brand-content">
          <h1>
            Glow with confidence.
            <br />
            Shine with beauty.
          </h1>

          <p>
            Premium skincare essentials for healthy,
            radiant, and naturally glowing skin.
          </p>
        </div>
      </div>

      <div className="login-form-panel">
        <div className="login-card">
          <div className="login-icon">
            <Flower2 size={35} strokeWidth={1.5} />
          </div>

          <div className="login-brand-name">
            Lynlou Skin Essentials
          </div>

          <div className="login-brand-subtitle">
            Luxury Beauty & Wellness
          </div>

          <div className="login-divider" />

          <h1>Welcome Back</h1>

          <p className="login-description">
            Sign in to access your account.
          </p>

          <form onSubmit={handleLogin}>
            {(error || authError) && (
              <div className="login-error">
                {error || authError}
              </div>
            )}

            <div className="login-form-group">
              <label htmlFor="email">Email Address</label>
              <input
                id="email"
                type="email"
                placeholder="Enter your email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>

            <div className="login-form-group">
              <label htmlFor="password">Password</label>

              <div className="password-wrapper">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />

                <button
                  type="button"
                  className="password-toggle"
                  aria-label={
                    showPassword ? "Hide password" : "Show password"
                  }
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? (
                    <EyeOff size={18} />
                  ) : (
                    <Eye size={18} />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="login-btn"
              disabled={submitting}
            >
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>

          <div className="login-footer">
            © {new Date().getFullYear()} Lynlou Skin Essentials.
            All rights reserved.
          </div>
        </div>
      </div>
    </div>
  );
}