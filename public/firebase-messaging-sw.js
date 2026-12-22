// Copy ONLY the public web app config from your Firebase project.
// Replace placeholders before deploying.
importScripts("https://www.gstatic.com/firebasejs/13.0.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.0.0/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyBd701Myr8BOGfHU25L3DiM8pp3wiOI_94",
  authDomain: "skinessentialapp.firebaseapp.com",
  projectId: "skinessentialapp",
  storageBucket: "skinessentialapp.firebasestorage.app",
  messagingSenderId: "596299300920",
  appId: "1:596299300920:web:375494ff383903d745a6cd"
});
firebase.messaging();
// FCM automatically renders background notification payloads.
// Do not call showNotification again here; that would duplicate notifications.
self.addEventListener("install", () => self.skipWaiting());
