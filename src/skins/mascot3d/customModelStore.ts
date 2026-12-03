/**
 * Local IndexedDB + localStorage cross-window store for user-imported custom 3D `.glb` mascots.
 * Works 100% offline under strict CSP (`connect-src 'self'`) using `GLTFLoader.parse(ArrayBuffer)`.
 */

const DB_NAME = "rom-custom-models";
const STORE_NAME = "models";
const RECORD_KEY = "active-custom-glb";
const META_KEY = "rom-custom-glb-meta";
const CHANGE_EVENT = "rom:custom-glb-changed";

export const MAX_CUSTOM_GLB_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export interface CustomGlbMeta {
  name: string;
  sizeBytes: number;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export function getCustomGlbMeta(): CustomGlbMeta | null {
  try {
    const raw = window.localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomGlbMeta;
    if (!parsed || typeof parsed.name !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function loadCustomGlbBuffer(): Promise<ArrayBuffer | null> {
  try {
    const db = await openDb();
    return await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof ArrayBuffer ? val : null);
      };
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
    });
  } catch {
    return null;
  }
}

/** Validates GLB binary magic header ("glTF" = 0x46546C67) and saves to IndexedDB. */
export async function saveCustomGlbFile(file: File): Promise<CustomGlbMeta> {
  if (file.size === 0) {
    throw new Error("Selected .glb file is empty.");
  }
  if (file.size > MAX_CUSTOM_GLB_BYTES) {
    throw new Error("Model file is larger than 25 MB. Please use an optimized .glb file.");
  }

  const buffer = await file.arrayBuffer();
  if (buffer.byteLength < 12) {
    throw new Error("Invalid .glb file.");
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new Error("Not a valid binary glTF (.glb) file.");
  }

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(buffer, RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
  });

  const meta: CustomGlbMeta = {
    name: file.name,
    sizeBytes: file.size,
    updatedAt: Date.now(),
  };
  window.localStorage.setItem(META_KEY, JSON.stringify(meta));
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  return meta;
}

export async function clearCustomGlb(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
    });
  } catch {
    // Ignore cleanup errors
  }
  window.localStorage.removeItem(META_KEY);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function subscribeCustomGlbChanges(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === META_KEY) listener();
  };
  const onLocal = () => listener();
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onLocal);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onLocal);
  };
}
