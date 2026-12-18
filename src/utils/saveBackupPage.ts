import { doc, getFirestore, setDoc } from 'firebase/firestore/lite';
import { auth } from '../firebase/config';
import firebaseConfig from '../../firebase-applet-config.json';

// Firestore Lite fails offline instead of queuing a write and leaving the
// page indefinitely in the uploading state. Only acknowledge a confirmed save.
export async function saveBackupPage(image: File) {
  if (!auth.currentUser || image.type !== 'image/jpeg' || image.size > 680 * 1024) {
    throw new Error('Backup storage unavailable');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(new Error('Could not read the prepared page'));
    reader.readAsDataURL(image);
  });
  const db = getFirestore(auth.app, firebaseConfig.firestoreDatabaseId);
  const id = `uu_paper_${crypto.randomUUID()}.jpg`;
  await setDoc(doc(db, 'paper_images', id), {
    dataUrl, contentType: 'image/jpeg', createdAt: new Date().toISOString()
  });
  return { url: `/api/image/${id}`, id };
}
