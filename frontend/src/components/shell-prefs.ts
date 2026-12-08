/** Admin shell theme + language (smooth switch); the hooks live in shared/ds5/shell-prefs.ts. */
import { useShellTheme as useSharedShellTheme } from '@ds5';

export { useShellLanguage, LANGUAGE_KEY, LANGUAGE_EVENT } from '@ds5';

export function useShellTheme() {
  return useSharedShellTheme('admin-ui-theme');
}
