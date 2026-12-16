// 26.12.15.6 07:44PM
/**
 * Identity of the running build - logged at startup, returned by /api/health, shown in the
 * admin dashboard, so "which build is this?" always has an answer. Bump `build` with every
 * build that leaves this machine; a version string must name exactly one build.
 */
export const BUILD_INFO = {
  version: '1.0.0',
  build: '26.12.15.6',
} as const;
