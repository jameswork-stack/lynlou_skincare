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

  let notificationCleanupFailed = false;
  let timeoutId;

  if (role === "admin" && auth.currentUser) {
    try {
      const { disableAdminPush } = await import(
        "../utils/adminInvitePush"
      );

      await Promise.race([
        disableAdminPush(auth.currentUser.uid),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            reject(new Error("Notification cleanup timed out."));
          }, 5000);
        }),
      ]);
    } catch (error) {
      console.warn("Notification cleanup failed:", error);
      notificationCleanupFailed = true;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  await signOut(auth);

  if (notificationCleanupFailed) {
    alert(
      "Logged out successfully. Please disable notifications in your device settings because notification cleanup failed."
    );
  }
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