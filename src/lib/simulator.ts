/**
 * The development ordering simulator stands in for WhatsApp until the Meta
 * integration (Phase 4) is connected. It is never available in production
 * unless explicitly enabled for a staging deployment.
 */
export function simulatorEnabled() {
  return process.env.NODE_ENV !== "production" || process.env.ENABLE_DEV_SIMULATOR === "1";
}
