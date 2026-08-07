/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { ICssTheme } from '@/common/config/storage';
import type { Theme, ThemeAppearance } from '@/common/theme/types';
import { BUILTIN_THEMES } from '@renderer/theme/builtinThemes';
import { resolveExtensionAssetUrl } from '@renderer/utils/platform';

function resolveAppearance(appearance: ThemeAppearance | undefined): ThemeAppearance {
  return appearance === 'dark' ? 'dark' : 'light';
}

export function toExtensionTheme(theme: ICssTheme): Theme {
  return {
    id: theme.id,
    name: theme.name,
    cover: resolveExtensionAssetUrl(theme.cover),
    css: theme.css,
    appearance: resolveAppearance(theme.appearance),
    builtin: true,
    created_at: theme.created_at ?? 0,
    updated_at: theme.updated_at ?? 0,
  };
}

export async function loadExtensionThemes(): Promise<Theme[]> {
  try {
    const themes = await ipcBridge.extensions.getThemes.invoke();
    return themes.map(toExtensionTheme);
  } catch {
    // Extensions are not available in every runtime, such as an early WebUI bootstrap.
    return [];
  }
}

export function dedupeThemes(themes: Theme[]): Theme[] {
  const seenIds = new Set<string>();
  return themes.filter((theme) => {
    if (!theme?.id || seenIds.has(theme.id)) return false;
    seenIds.add(theme.id);
    return true;
  });
}

/** Load every selectable theme so display, startup, and selection resolve the same IDs. */
export async function loadSelectableThemes(userThemes: Theme[]): Promise<Theme[]> {
  const extensionThemes = await loadExtensionThemes();
  return dedupeThemes([...BUILTIN_THEMES, ...extensionThemes, ...userThemes]);
}
