// Entrada do pacote do Firebase usado pelo app (vira www/vendor/firebase.js, exposto em window.FB).
// Empacotado localmente para o app abrir sem internet. Gerar de novo: bash construir.sh
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  setPersistence, browserLocalPersistence, browserSessionPersistence
} from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentSingleTabManager, memoryLocalCache,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, writeBatch,
  query, where, orderBy, limit, serverTimestamp, Timestamp, deleteField, onSnapshotsInSync
} from 'firebase/firestore';

window.FB = {
  initializeApp,
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  setPersistence, browserLocalPersistence, browserSessionPersistence,
  initializeFirestore, persistentLocalCache, persistentSingleTabManager, memoryLocalCache,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, writeBatch,
  query, where, orderBy, limit, serverTimestamp, Timestamp, deleteField, onSnapshotsInSync
};
