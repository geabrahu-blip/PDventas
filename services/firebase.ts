import { initializeApp } from "firebase/app";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getStorage } from "firebase/storage";

const useEmulator = import.meta.env.VITE_USE_EMULATOR === 'true';

// Your web app's Firebase configuration
// Fallback to hardcoded values to prevent white screen in deployments
// without environment variables configured. Firebase config for the web is safe to be public.
const firebaseConfig = useEmulator
  ? {
      apiKey: "demo-api-key",
      authDomain: "demo-pieldivina.firebaseapp.com",
      projectId: "demo-pieldivina",
      storageBucket: "demo-pieldivina.appspot.com",
      messagingSenderId: "000000000000",
      appId: "1:000000000000:web:demopieldivina",
    }
  : {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyAfyVb2Ib9llKot1iAckcOLfedv5nCJcmY",
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "pieldivina-8e167.firebaseapp.com",
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "pieldivina-8e167",
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "pieldivina-8e167.firebasestorage.app",
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "414757799407",
      appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:414757799407:web:59c41b8504469176ea221a"
    };

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize a secondary app for admin operations (like creating users)
// to prevent the main session from being logged out
const secondaryApp = initializeApp(firebaseConfig, "Secondary");

// Initialize Cloud Firestore and get a reference to the service
export const db = getFirestore(app);

// Initialize Firebase Authentication and get a reference to the service
export const auth = getAuth(app);

// Initialize Firebase Storage and get a reference to the service
export const storage = getStorage(app);

// Initialize secondary auth
export const secondaryAuth = getAuth(secondaryApp);

if (useEmulator) {
  connectFirestoreEmulator(db, "127.0.0.1", 8088);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectAuthEmulator(secondaryAuth, "http://127.0.0.1:9099", { disableWarnings: true });
}
