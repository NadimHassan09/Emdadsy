import './ds5.css';
// Also imported here: shared/design-system-next lists only globals.css under "sideEffects", so the bundler
// drops the copy imported from @ds and a production build would ship without these fixes (2026-12-17).
import './ds5-fixes.css';
export * from './components';
export * from './shell';
export * from './print';
export * from './pdf-document';
export { smoothSwitch } from './motion';
export { useShellTheme, useShellLanguage, LANGUAGE_KEY, LANGUAGE_EVENT } from './shell-prefs';
export type { IconName } from './icons';
