// Runtime-local tombstones: conversation IDs are immutable and never reused.
// Filter stale polling snapshots as well as local runtime projections.
const deleted = new Set();
const deletedProjects = new Set();
export function markProjectDeleted(id) { deletedProjects.add(id); }
export function isProjectDeleted(id) { return deletedProjects.has(id); }
export function markConversationDeleted(id) { deleted.add(id); }
export function isConversationDeleted(id) { return deleted.has(id); }
