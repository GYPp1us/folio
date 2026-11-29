import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

type Theme = "dark" | "light";
const storageKey = "folio-theme";

export function savedTheme(): Theme {
  try {
    if (localStorage.getItem(storageKey) === "light") return "light";
  } catch {
    // Theme switching still works when storage is unavailable.
  }
  return "dark";
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new Event("folio-theme"));
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#171c1a" : "#fafbf8");
}

export function ThemeToggle({
  onSave,
}: {
  onSave?: (theme: Theme) => Promise<void>;
}) {
  const [dark, setDark] = useState(
    () => document.documentElement.dataset.theme !== "light",
  );
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const sync = () =>
      setDark(document.documentElement.dataset.theme !== "light");
    window.addEventListener("folio-theme", sync);
    return () => window.removeEventListener("folio-theme", sync);
  }, []);
  return (
    <button
      type="button"
      className="icon theme-toggle"
      aria-label="黑色主题"
      aria-pressed={dark}
      disabled={pending}
      title={dark ? "切换到浅色主题" : "切换到黑色主题"}
      onClick={async () => {
        const next = dark ? "light" : "dark";
        if (onSave) {
          setPending(true);
          try {
            await onSave(next);
          } catch {
            return;
          } finally {
            setPending(false);
          }
        }
        applyTheme(next);
        setDark(!dark);
        try {
          localStorage.setItem(storageKey, next);
        } catch {
          // The change still applies to this page.
        }
      }}
    >
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
