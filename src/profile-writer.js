// IndexedDB grants a version upgrade only after all previous connections close.
// This separate database coordinates synchronous localStorage writes,
// including on LAN HTTP origins. It never upgrades the report database.
export function createProfileWriter(key) {
  const databaseName = key + "-writer";
  let connection = null,
    token = null,
    attempt = 0,
    notify = null,
    busy = 0,
    releasing = false,
    minimumRevision = 0,
    synced = false;
  function release() {
    if (!connection) return;
    connection.close();
    connection = null;
    token = null;
    releasing = false;
    notify?.("other");
  }
  function acquire() {
    if (token) return;
    const current = ++attempt;
    notify?.("opening");
    function open(version) {
      let request,
        upgraded = false,
        expected = 0;
      try {
        request =
          version === undefined
            ? indexedDB.open(databaseName)
            : indexedDB.open(databaseName, version);
      } catch {
        notify?.("unavailable");
        return;
      }
      request.onupgradeneeded = () => {
        upgraded = true;
        const db = request.result;
        if (!db.objectStoreNames.contains("handoff")) db.createObjectStore("handoff");
        const store = request.transaction.objectStore("handoff"),
          witness = store.get("next");
        witness.onsuccess = () => {
          if (witness.result?.version !== db.version) return;
          expected = witness.result.revision;
          // Even a canceled applicant may consume this database version. Forward
          // the fence inside the upgrade itself, before another applicant can enter.
          store.put({ version: db.version + 1, revision: expected }, "next");
        };
      };
      request.onblocked = () => {
        if (current === attempt) notify?.("waiting");
      };
      request.onerror = () => {
        if (current === attempt)
          notify?.(request.error?.name === "VersionError" ? "other" : "unavailable");
      };
      request.onsuccess = () => {
        const db = request.result;
        if (current !== attempt) {
          db.close();
          return;
        }
        if (!upgraded) {
          db.close();
          if (version === undefined) open(db.version + 1);
          else notify?.("other");
          return;
        }
        connection = db;
        token = db;
        minimumRevision = expected;
        synced = expected === 0;
        db.onversionchange = () => {
          releasing = true;
          if (!busy) release();
        };
        db.onclose = () => {
          if (connection === db) {
            connection = null;
            token = null;
            releasing = false;
            notify?.("unavailable");
          }
        };
        notify?.("editing");
      };
    }
    open();
  }
  return {
    get token() {
      return token;
    },
    get minimumRevision() {
      return minimumRevision;
    },
    acceptRevision(revision) {
      synced = revision >= minimumRevision;
      return synced;
    },
    // A different renderer can acquire IndexedDB before its localStorage cache
    // receives the preceding save. Queue a small receipt before each write.
    // A closing connection drains its transactions before granting an upgrade.
    persist(revision, write) {
      const db = connection,
        tx = db.transaction("handoff", "readwrite");
      tx.objectStore("handoff").put({ version: db.version + 1, revision }, "next");
      try {
        write();
      } catch (error) {
        tx.abort();
        throw error;
      }
      tx.onabort = () => {
        if (connection === db) {
          release();
          notify?.("unavailable");
        }
      };
    },
    acquire,
    start(onStatus) {
      notify = onStatus;
      acquire();
    },
    stop() {
      ++attempt;
      notify = null;
      token = null;
      // A pagehide invalidates old callbacks immediately. Keep the connection
      // until an in-flight file operation has rolled back, or the document closes.
      if (busy) releasing = true;
      else release();
    },
    async withFiles(work) {
      if (!token || releasing || !synced) throw Error("请先在此页面取得编辑权，再重试");
      busy++;
      try {
        return await work();
      } finally {
        busy--;
        if (!busy && releasing) release();
      }
    },
  };
}
