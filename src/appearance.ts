import { defaultPreferences, type Preferences } from "../shared/preferences";
import { applyTheme, savedTheme } from "./ThemeToggle";
let original: string | undefined;
export function setBundledWallpaper(url?: string) {
  original = url;
}
export function resolvedPreferences(saved?: Partial<Preferences>): Preferences {
  const cachedView = localStorage.getItem("yj-view"),
    cachedReview = localStorage.getItem("folio-review");
  return {
    ...defaultPreferences,
    theme: savedTheme(),
    ...(cachedView === "zh" || cachedView === "original"
      ? { view: cachedView }
      : {}),
    ...(cachedReview === "direct" || cachedReview === "manual"
      ? { reviewMode: cachedReview }
      : {}),
    ...saved,
  };
}
export function applyAppearance(saved?: Partial<Preferences>) {
  const prefs = resolvedPreferences(saved);
  applyTheme(prefs.theme);
  const root = document.documentElement;
  root.dataset.typography = prefs.typography;
  root.dataset.font = prefs.font;
  root.dataset.locale = prefs.locale;
  root.lang = prefs.locale;
  const url =
    prefs.wallpaper === "bundled"
      ? original
      : prefs.wallpaper === "none"
        ? ""
        : prefs.wallpaper;
  root.toggleAttribute("data-wallpaper", !!url);
  if (url)
    root.style.setProperty(
      "--folio-wallpaper",
      "url(" + JSON.stringify(url) + ")",
    );
  else root.style.removeProperty("--folio-wallpaper");
}
export function formatLocale() {
  return typeof document !== "undefined"
    ? document.documentElement.dataset.locale || "zh-CN"
    : "zh-CN";
}
export async function loadWallpaper(file: File) {
  if (
    !["image/png", "image/webp", "image/jpeg"].includes(file.type) ||
    file.size > 8 * 1024 * 1024
  )
    throw new Error("请选择 8 MB 以内的 PNG、JPEG 或 WebP 图片。");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const longest of [960, 720, 480, 320]) {
      const scale = Math.min(
        1,
        longest / Math.max(bitmap.width, bitmap.height),
      );
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("此浏览器无法读取图片。");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/webp", 0.82);
      if (data.startsWith("data:image/webp;base64,") && data.length <= 170000)
        return data;
    }
    throw new Error("图片压缩失败，请尝试较小的图片。");
  } finally {
    bitmap.close();
  }
}
