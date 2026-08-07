/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

// Compile-time product fork flag, injected by electron.vite.config.ts renderer.
// UNIONUI CUSTOMIZATION: UnionUI never enters the upstream discontinued-build
// migration flow, so the desktop app keeps its normal local update behavior.
declare const __IS_DISCONTINUED_BUILD__: boolean;

export const IS_DISCONTINUED_BUILD: boolean = false;
