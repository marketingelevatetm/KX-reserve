import { initializeApp } from "firebase/app";
import { getFirestore, collection, getDocs, query, where } from "firebase/firestore";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

const app = initializeApp({
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
});
const db = getFirestore(app);

async function run() {
  try {
    const q = query(collection(db, 'waitlist'), where('franchiseId', 'in', ['KwDWwE4UD1vRGOZMujcl', 'hq', 'all', '']));
    const f = await getDocs(q);
    console.log("Found:", f.docs.length);
    f.forEach(d => console.log(d.id, d.data()));
    process.exit(0);
  } catch (err) {
    console.error("Firebase Query Error:", err);
    process.exit(1);
  }
}
run();
