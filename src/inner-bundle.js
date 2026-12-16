/**
 * Lazy-loaded inner UI runtime bundle (views, icons, UI motion FX, music, vitals, dialog).
 * Dynamically imported after intro frame 1 or on bloom so cold intro load stays lean.
 */
export { createUiFx } from "./ui-fx.js";
export { createMusicController } from "./music.js";
export { createVitalsController } from "./vitals.js";
export { createDialogController } from "./dialog.js";
export {
  getToolsGroupItems,
  getWorksList,
  renderContactView,
  renderHomeView,
  renderToolsView,
  renderWorksView,
} from "./views.js";
export {
  attachImageFallbacks,
  getGearIllustrationSvg,
  getToolMonogramHtml,
} from "./icons.js";
export {
  captureWarpTarget,
  warmSnapshotAssets,
} from "./dom-snapshot.js";
