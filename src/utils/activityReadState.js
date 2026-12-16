export const ACTIVITY_READ_STATE_EVENT = "lynlou-activity-read-state-change";

export const activityReadStorageKey = (uid) =>
  `lynlou:viewed-activities:${uid}`;

export function getViewedActivityIds(uid) {
  if (!uid) return new Set();

  try {
    const stored = window.localStorage.getItem(activityReadStorageKey(uid));
    if (!stored) return new Set();

    const ids = JSON.parse(stored);
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
      throw new Error("Invalid saved activity read state.");
    }

    return new Set(ids);
  } catch (error) {
    console.error("Unable to load activity viewed state:", error);
    return new Set();
  }
}

export function markActivityViewed(uid, activityId) {
  if (!uid || !activityId) {
    throw new Error("A member and activity are required to save viewed state.");
  }

  const viewedIds = getViewedActivityIds(uid);
  viewedIds.add(activityId);

  try {
    window.localStorage.setItem(
      activityReadStorageKey(uid),
      JSON.stringify([...viewedIds])
    );
  } catch (error) {
    console.error("Unable to save activity viewed state:", error);
    throw error;
  }

  window.dispatchEvent(
    new CustomEvent(ACTIVITY_READ_STATE_EVENT, { detail: { uid } })
  );
  return viewedIds;
}
