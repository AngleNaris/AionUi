import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '@/common/theme/types';

const { getThemesMock } = vi.hoisted(() => ({ getThemesMock: vi.fn() }));

vi.mock('@/common', () => ({
  ipcBridge: {
    extensions: {
      getThemes: { invoke: getThemesMock },
    },
  },
}));

import { loadExtensionThemes, loadSelectableThemes } from '@/renderer/utils/theme/extensionThemes';

const userTheme: Theme = {
  id: 'user-theme',
  name: 'User Theme',
  appearance: 'light',
  css: ':root { --user-theme: 1; }',
  builtin: false,
  created_at: 1,
  updated_at: 1,
};

describe('extensionThemes', () => {
  beforeEach(() => {
    getThemesMock.mockReset();
  });

  it('maps an extension theme with its declared dark appearance', async () => {
    getThemesMock.mockResolvedValue([
      {
        id: 'ext-material-violet-dark',
        name: 'Material Violet Sharp Dark',
        css: ':root { --md-theme: dark; }',
        appearance: 'dark',
        created_at: 7,
        updated_at: 8,
      },
    ]);

    await expect(loadExtensionThemes()).resolves.toMatchObject([
      {
        id: 'ext-material-violet-dark',
        appearance: 'dark',
        builtin: true,
      },
    ]);
  });

  it('keeps legacy extensions compatible by defaulting their appearance to light', async () => {
    getThemesMock.mockResolvedValue([
      {
        id: 'ext-legacy-theme',
        name: 'Legacy Theme',
        css: ':root { --legacy-theme: 1; }',
        created_at: 0,
        updated_at: 0,
      },
    ]);

    await expect(loadExtensionThemes()).resolves.toMatchObject([{ id: 'ext-legacy-theme', appearance: 'light' }]);
  });

  it('includes extension themes in the same selectable list used for activation', async () => {
    getThemesMock.mockResolvedValue([
      {
        id: 'ext-material-violet-dark',
        name: 'Material Violet Sharp Dark',
        css: ':root { --md-theme: dark; }',
        appearance: 'dark',
        created_at: 0,
        updated_at: 0,
      },
    ]);

    const themes = await loadSelectableThemes([userTheme]);

    expect(themes.map((theme) => theme.id)).toContain('ext-material-violet-dark');
    expect(themes.find((theme) => theme.id === 'ext-material-violet-dark')).toMatchObject({
      appearance: 'dark',
      css: expect.stringContaining('--md-theme: dark'),
    });
    expect(themes.map((theme) => theme.id)).toContain('user-theme');
  });

  it('returns only built-in and user themes when the extension endpoint is unavailable', async () => {
    getThemesMock.mockRejectedValue(new Error('backend not ready'));

    const themes = await loadSelectableThemes([userTheme]);

    expect(themes.map((theme) => theme.id)).not.toContain('ext-material-violet-dark');
    expect(themes.map((theme) => theme.id)).toContain('user-theme');
  });
});
