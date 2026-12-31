// Browser and Electron on macOS both report "MacIntel" for navigator.platform.
export const isMac = typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac')

// Use the modifier name people actually press on this desktop.
export const shortcut = (key: string) => (isMac ? '⌘' : 'Ctrl+') + key
