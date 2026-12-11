// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The account dialogs' shared classes: Forecaster's own dialog look (ConfirmDialog's), so no new colour is measured.
 * Never on an element that carries an `sf-` frame class (the frame's stylesheet is unlayered and wins).
 */
export const OVERLAY = 'fixed inset-0 z-50 flex items-center justify-center'
export const BACKDROP = 'absolute inset-0 bg-black/50'
export const PANEL = 'relative z-10 w-full max-w-md rounded-lg bg-white dark:bg-gray-800 p-6 shadow-xl mx-4 space-y-4'
export const TITLE = 'text-lg font-semibold text-spert-text dark:text-gray-100 outline-none'
export const TEXT = 'text-sm text-spert-text dark:text-gray-200'
/** The Microsoft note and the hints: 6.94 on the info ground, 7.56 on white (v0.53.0, F3). */
export const MUTED = 'text-xs text-gray-600 dark:text-gray-400'
export const ERROR = 'text-xs text-red-600 dark:text-red-400'
/** Links in a dialog's running text: 5.25 light, 5.56 dark (v0.53.0, F1). */
export const LINK =
  'text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-colors underline'
export const BTN_SECONDARY =
  'px-4 py-2 text-sm font-medium rounded border border-spert-border dark:border-gray-600 bg-white dark:bg-gray-700 text-spert-text dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
export const BTN_PRIMARY =
  'px-4 py-2 text-sm font-medium rounded text-white transition-colors bg-spert-blue hover:bg-spert-blue-dark disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer'
export const CLOSE_X =
  'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 text-xl leading-none cursor-pointer'
export const LINK_BUTTON = 'text-blue-600 dark:text-blue-400 underline cursor-pointer'
