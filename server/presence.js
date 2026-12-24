// Tracks how many live sockets each user has (for online indicators).
const counts = new Map();

export function addOnline(userId) {
  const n = (counts.get(userId) || 0) + 1;
  counts.set(userId, n);
  return n === 1;
}

export function removeOnline(userId) {
  const n = (counts.get(userId) || 0) - 1;
  if (n <= 0) {
    counts.delete(userId);
    return true;
  }
  counts.set(userId, n);
  return false;
}

export function isOnline(userId) {
  return (counts.get(userId) || 0) > 0;
}

export function onlineUserIds() {
  return [...counts.keys()];
}
