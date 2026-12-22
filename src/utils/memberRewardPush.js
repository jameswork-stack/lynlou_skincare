import { getAuth } from "firebase/auth";
import { getMessaging, getToken, deleteToken, isSupported } from "firebase/messaging";
import { doc, setDoc, deleteDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";

const storageKey = uid => "lynlou-member-reward-push-" + uid;

function deviceRef(uid, create = false) {
  let id = localStorage.getItem(storageKey(uid));
  if (!id && create) {
    id = crypto.randomUUID();
    localStorage.setItem(storageKey(uid), id);
  }
  return id ? doc(db, "memberPushDevices", uid + "_" + id) : null;
}

export function hasMemberRewardPush(uid) {
  try {
    return typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      localStorage.getItem(storageKey(uid) + "-enabled") === "yes";
  } catch { return false; }
}

export async function enableMemberRewardPush(uid) {
  if (!window.isSecureContext || !("Notification" in window) ||
      !("serviceWorker" in navigator)) {
    throw new Error("Use the HTTPS app in a supported browser. On iPhone, install it on the Home Screen first.");
  }
  // Request permission directly from the button click, before asynchronous setup.
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Allow notifications in your phone or browser settings.");
  if (!(await isSupported())) throw new Error("Firebase Messaging is not supported on this device.");
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) throw new Error("Add VITE_FIREBASE_VAPID_KEY to .env.local, then rebuild.");
  if (getAuth().currentUser?.uid !== uid) throw new Error("Please sign in again.");

  const base = new URL(import.meta.env.BASE_URL, window.location.origin);
  // Separate scope: do not replace the existing Vite PWA service worker.
  const registration = await navigator.serviceWorker.register(
    new URL("firebase-messaging-sw.js", base).href,
    { scope: new URL("firebase-cloud-messaging-push-scope/", base).pathname }
  );
  // Wait for this specific worker, not navigator.serviceWorker.ready (which
  // might resolve to the existing offline PWA worker).
  if (!registration.active || registration.active.state !== "activated") {
    await new Promise((resolve, reject) => {
      let observed;
      const cleanup = () => {
        clearTimeout(timer);
        registration.removeEventListener("updatefound", check);
        observed?.removeEventListener("statechange", check);
      };
      const check = () => {
        if (registration.active?.state === "activated") { cleanup(); resolve(); return; }
        const worker = registration.installing || registration.waiting || registration.active;
        if (worker !== observed) {
          observed?.removeEventListener("statechange", check);
          observed = worker;
          observed?.addEventListener("statechange", check);
        }
        if (worker?.state === "redundant") { cleanup(); reject(new Error("Messaging worker failed to install.")); }
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error("Messaging worker activation timed out.")); }, 20000);
      registration.addEventListener("updatefound", check);
      check();
    });
  }
  const messaging = getMessaging();
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error("Unable to register this device.");
  if (getAuth().currentUser?.uid !== uid) throw new Error("Account changed. Sign in again.");
  await setDoc(deviceRef(uid, true), { uid, token, updatedAt: serverTimestamp() });
  localStorage.setItem(storageKey(uid) + "-enabled", "yes");
}

// Call while still authenticated, before Firebase signOut().
export async function disableMemberRewardPush(uid) {
  const ref = deviceRef(uid);
  if (!ref) return;
  await deleteDoc(ref);
  localStorage.removeItem(storageKey(uid) + "-enabled");
  // The server-side record is already revoked even if browser cleanup fails.
  if (await isSupported()) {
    try { await deleteToken(getMessaging()); } catch { /* no server registration remains */ }
  }
}
