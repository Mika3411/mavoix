const { supabaseRestRequest } = require("./supabase-rest");

const DEFAULT_ALERT_HISTORY_LIMIT = 20;
const DEFAULT_MESSAGE_HISTORY_LIMIT = 80;
const DEFAULT_MESSAGE_RETENTION_MS = Math.max(
  0,
  Number(process.env.MESSAGE_RETENTION_MS || 24 * 60 * 60 * 1000)
);

function getTimestamp(payload) {
  const timestamp = Date.parse(payload?.createdAt || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function getMessageTimestamp(payload) {
  const timestamp = Date.parse(payload?.createdAt || "");
  return Number.isFinite(timestamp) ? timestamp : Date.now();
}

function mergeById(records) {
  const recordsById = new Map();
  for (const record of records) {
    if (record?.id) {
      recordsById.set(record.id, record);
    }
  }
  return Array.from(recordsById.values()).sort(
    (a, b) => getTimestamp(a) - getTimestamp(b)
  );
}

function normalizeStoredAlertRow(row) {
  return {
    id: String(row?.id || ""),
    createdAt: String(row?.created_at || ""),
    profileName: String(row?.profile_name || ""),
    message: String(row?.message || ""),
    lastUnreadMessage: String(row?.last_unread_message || ""),
  };
}

function readFieldForRole(role) {
  return role === "caregiver" ? "readByCaregiverAt" : "readByUserAt";
}

function normalizeMessageIds(messageIds) {
  if (!Array.isArray(messageIds)) return [];

  const seen = new Set();
  const normalized = [];
  for (const value of messageIds) {
    const id = String(value || "").trim();
    if (!id || id.length > 120 || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
    if (normalized.length >= 80) break;
  }

  return normalized;
}

function mergeMessagePayload(existing, payload) {
  if (!existing) return payload;
  const deliveredTo = Math.max(
    Number(existing.deliveredTo || 0) || 0,
    Number(payload.deliveredTo || 0) || 0
  );

  return {
    ...existing,
    ...payload,
    deliveredTo,
    deliveredAt: payload.deliveredAt || existing.deliveredAt || "",
    readByUserAt: payload.readByUserAt || existing.readByUserAt || "",
    readByCaregiverAt:
      payload.readByCaregiverAt || existing.readByCaregiverAt || "",
  };
}

function logSupabaseStoreWarning(action, response) {
  const detail = String(response?.body || response?.error || "").slice(0, 240);
  console.warn(
    `Supabase caregiver store ${action} failed`,
    response?.statusCode || 0,
    detail
  );
}

function createCaregiverStore({
  alertHistoryLimit = DEFAULT_ALERT_HISTORY_LIMIT,
  messageHistoryLimit = DEFAULT_MESSAGE_HISTORY_LIMIT,
  messageRetentionMs = DEFAULT_MESSAGE_RETENTION_MS,
  request = supabaseRestRequest,
} = {}) {
  const alertHistory = new Map();
  const messageHistory = new Map();

  function getAlertHistoryInMemory(roomKey) {
    if (!alertHistory.has(roomKey)) {
      alertHistory.set(roomKey, []);
    }

    return alertHistory.get(roomKey);
  }

  function saveAlertInMemory(roomKey, payload) {
    const history = getAlertHistoryInMemory(roomKey);
    history.push(payload);
    if (history.length > alertHistoryLimit) {
      history.splice(0, history.length - alertHistoryLimit);
    }
  }

  function getMessageHistoryInMemory(roomKey) {
    if (!messageHistory.has(roomKey)) {
      messageHistory.set(roomKey, []);
    }

    const history = messageHistory.get(roomKey);
    pruneMessageHistory(history);
    return history;
  }

  function pruneMessageHistory(history) {
    if (!history) return;

    if (messageRetentionMs > 0) {
      const cutoff = Date.now() - messageRetentionMs;
      for (let index = history.length - 1; index >= 0; index -= 1) {
        if (getMessageTimestamp(history[index]) < cutoff) {
          history.splice(index, 1);
        }
      }
    }

    if (history.length > messageHistoryLimit) {
      history.splice(0, history.length - messageHistoryLimit);
    }
  }

  function saveMessageInMemory(roomKey, payload) {
    const history = getMessageHistoryInMemory(roomKey);
    const index = history.findIndex((item) => item?.id === payload?.id);
    if (index >= 0) {
      history[index] = mergeMessagePayload(history[index], payload);
    } else {
      history.push(payload);
    }
    pruneMessageHistory(history);
  }

  function markMessagesDeliveredInMemory(
    roomKey,
    recipientRole,
    messageIds,
    deliveredAt
  ) {
    const ids = new Set(messageIds);
    const history = getMessageHistoryInMemory(roomKey);

    for (let index = 0; index < history.length; index += 1) {
      const item = history[index];
      if (!item?.id || !ids.has(item.id)) continue;
      if (item.senderRole === recipientRole) continue;

      history[index] = mergeMessagePayload(item, {
        deliveredTo: Math.max(1, Number(item.deliveredTo || 0) || 0),
        deliveredAt: item.deliveredAt || deliveredAt,
      });
    }
  }

  function markMessagesReadInMemory(roomKey, readerRole, messageIds, readAt) {
    const ids = new Set(messageIds);
    const history = getMessageHistoryInMemory(roomKey);
    const readField = readFieldForRole(readerRole);

    for (let index = 0; index < history.length; index += 1) {
      const item = history[index];
      if (!item?.id || !ids.has(item.id)) continue;
      if (item.senderRole === readerRole) continue;

      history[index] = mergeMessagePayload(item, {
        deliveredTo: Math.max(1, Number(item.deliveredTo || 0) || 0),
        deliveredAt: item.deliveredAt || readAt,
        [readField]: item[readField] || readAt,
      });
    }
  }

  async function fetchStoredAlerts(roomKey, afterTimestamp, limit = 10) {
    const afterIso = new Date(afterTimestamp).toISOString();
    const filters = [
      `room_key=eq.${encodeURIComponent(roomKey)}`,
      `created_at=gt.${encodeURIComponent(afterIso)}`,
      "select=id,channel,profile_name,message,last_unread_message,created_at",
      "order=created_at.asc",
      `limit=${Math.max(1, Math.min(50, Number(limit) || 10))}`,
    ];
    const response = await request(
      "GET",
      `caregiver_alerts?${filters.join("&")}`
    );

    if (response.notConfigured) return null;
    if (!response.ok) {
      logSupabaseStoreWarning("alerts select", response);
      return null;
    }

    return Array.isArray(response.data)
      ? response.data.map(normalizeStoredAlertRow).filter((alert) => alert.id)
      : [];
  }

  async function saveStoredAlert(roomKey, channel, payload) {
    const response = await request(
      "POST",
      "caregiver_alerts?on_conflict=id",
      [
        {
          id: payload.id,
          room_key: roomKey,
          channel,
          profile_name: payload.profileName || null,
          message: payload.message || "",
          last_unread_message: payload.lastUnreadMessage || null,
          created_at: payload.createdAt || new Date().toISOString(),
        },
      ],
      { Prefer: "resolution=merge-duplicates,return=minimal" }
    );

    if (response.notConfigured) return false;
    if (!response.ok) {
      logSupabaseStoreWarning("alert upsert", response);
      return false;
    }

    return true;
  }

  async function getCaregiverAlertHistory(roomKey, afterTimestamp, limit = 10) {
    if (!Number.isFinite(afterTimestamp)) return [];

    const storedAlerts = await fetchStoredAlerts(roomKey, afterTimestamp, limit);
    const memoryAlerts = getAlertHistoryInMemory(roomKey).filter(
      (payload) => getTimestamp(payload) > afterTimestamp
    );

    if (storedAlerts) {
      return mergeById([...storedAlerts, ...memoryAlerts]).slice(-limit);
    }

    return memoryAlerts.slice(-limit);
  }

  async function getCaregiverAlertRange(roomKey, start, end, offset = 0, includeOverlaps = false) {
    const filters = new URLSearchParams({
      room_key: `eq.${roomKey}`,
      select: "id,profile_name,created_at,ended_at",
      order: "created_at.asc,id.asc",
      limit: "500",
      offset: String(offset),
    });
    if(includeOverlaps) filters.append('or', `(created_at.gte.${start},ended_at.gt.${start},ended_at.is.null)`);
    else filters.append("created_at", `gte.${start}`);
    filters.append("created_at", `lt.${end}`);
    const response = await request("GET", `caregiver_alerts?${filters}`);
    if (response.notConfigured) {
      // Never present the short-lived delivery cache as a complete archive.
      throw new Error("Le stockage permanent des appels n’est pas configuré sur le serveur.");
    }
    if (!response.ok || !Array.isArray(response.data)) {
      throw new Error("L’historique est indisponible. Réessayez plus tard.");
    }
    return response.data.map((row) => ({
      id: String(row.id), profileName: String(row.profile_name || ""),
      createdAt: String(row.created_at), endedAt: row.ended_at || null,
    }));
  }

  async function saveCaregiverAlert(roomKey, channel, payload) {
    saveAlertInMemory(roomKey, payload);
    await saveStoredAlert(roomKey, channel, payload);
  }

  // Messages between the person and the caregiver stay in server memory only
  // (24 h at most, 80 per room). They are never written to Supabase: this is
  // what the privacy page promises.
  async function getCaregiverMessages(roomKey) {
    return [...getMessageHistoryInMemory(roomKey)];
  }

  async function saveCaregiverMessage(roomKey, payload) {
    saveMessageInMemory(roomKey, payload);
  }

  async function markCaregiverMessagesDelivered(roomKey, recipientRole, messageIds) {
    const ids = normalizeMessageIds(messageIds);
    const deliveredAt = new Date().toISOString();
    if (ids.length === 0) {
      return { messageIds: [], deliveredAt };
    }

    markMessagesDeliveredInMemory(roomKey, recipientRole, ids, deliveredAt);
    return { messageIds: ids, deliveredAt };
  }

  async function markCaregiverMessagesRead(roomKey, readerRole, messageIds) {
    const ids = normalizeMessageIds(messageIds);
    const readAt = new Date().toISOString();
    if (ids.length === 0) {
      return { messageIds: [], readAt };
    }

    markMessagesReadInMemory(roomKey, readerRole, ids, readAt);
    return { messageIds: ids, readAt };
  }

  return {
    getCaregiverAlertRange,
    getCaregiverAlertHistory,
    getCaregiverMessages,
    markCaregiverMessagesDelivered,
    markCaregiverMessagesRead,
    saveCaregiverAlert,
    saveCaregiverMessage,
  };
}

module.exports = {
  ...createCaregiverStore(),
  createCaregiverStore,
  normalizeStoredAlertRow,
};
