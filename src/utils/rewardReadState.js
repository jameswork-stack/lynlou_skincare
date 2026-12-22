// Unread state is per signed-in member and per browser/PWA.
// No write to Firestore, and no change to reward documents.
export const REWARD_READ_STATE_EVENT = "lynlou-reward-read-state";
export const rewardReadStorageKey = uid => "lynlou:viewed-rewards:" + uid;
const sessionFallback = new Map();

export function getViewedRewardIds(uid) {
  const fallback = sessionFallback.get(uid) || new Set();
  if (!uid) return new Set();
  try {
    const raw = JSON.parse(localStorage.getItem(rewardReadStorageKey(uid)) || "[]");
    const saved = Array.isArray(raw) ? raw.filter(id => typeof id === "string") : [];
    return new Set([...saved, ...fallback]);
  } catch {
    return new Set(fallback);
  }
}

export function markRewardsViewed(uid, ids) {
  if (!uid || !Array.isArray(ids)) return;
  const viewed = getViewedRewardIds(uid);
  const before = viewed.size;
  for (const id of ids) {
    if (typeof id === "string" && id) viewed.add(id);
  }
  if (viewed.size === before) return;
  try {
    localStorage.setItem(rewardReadStorageKey(uid), JSON.stringify([...viewed]));
    sessionFallback.delete(uid);
  } catch {
    sessionFallback.set(uid, viewed);
  }
  window.dispatchEvent(new CustomEvent(REWARD_READ_STATE_EVENT, { detail: { uid } }));
}
