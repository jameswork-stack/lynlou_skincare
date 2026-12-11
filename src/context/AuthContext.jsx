import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import {
  onAuthStateChanged,
  signOut,
} from "firebase/auth";

import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebase";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let active = true;
    let requestId = 0;

    const unsubscribe = onAuthStateChanged(
      auth,
      async (currentUser) => {
        const id = ++requestId;

        setLoading(true);
        setUser(null);
        setRole(null);
        setProfile(null);

        if (!currentUser) {
          setLoading(false);
          return;
        }

        setAuthError("");

        try {
          const userRef = doc(
            db,
            "users",
            currentUser.uid
          );

          const userSnap = await getDoc(userRef);

          if (!active || id !== requestId) return;

          if (!userSnap.exists()) {
            throw new Error(
              "Account profile was not found."
            );
          }

          const userData = userSnap.data();

          if (
            userData.role !== "admin" &&
            userData.role !== "member"
          ) {
            throw new Error("Invalid account role.");
          }

          setUser(currentUser);
          setRole(userData.role);
          setProfile(userData);
        } catch (error) {
          if (!active || id !== requestId) return;

          console.error(error);

          setAuthError(
            "Unable to access your account profile. Please contact the administrator."
          );

          await signOut(auth).catch(console.error);
        } finally {
          if (active && id === requestId) {
            setLoading(false);
          }
        }
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const logout = async () => {
    setAuthError("");
    await signOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        profile,
        loading,
        authError,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}