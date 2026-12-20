/** The renderer can navigate only within this workspace. */
export const isAppRoute = (route: unknown): route is string => typeof route === 'string' &&
  (['', '/meetings', '/chat', '/data', '/trash', '/settings', '/settings/recordings', '/settings/notes-model', '/settings/speakers'].includes(route) || /^\/(?:note|chat|folder)\/[\w-]+$/.test(route))
