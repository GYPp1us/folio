import { t } from "./i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, PanelRight, X } from "lucide-react";

export function ContextCanvas({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [wide, setWide] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(onClose);
  dismiss.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector(
          '[data-state="open"][role="dialog"], [role="listbox"]',
        )
      )
        dismiss.current();
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <aside
      aria-label={t("上下文画布")}
      className={"context-canvas" + (wide ? " expanded" : "")}
    >
      <header>
        <PanelRight size={16} />
        <h2>{title}</h2>
        <button
          className="icon"
          aria-label={wide ? t("恢复分屏") : t("展开画布")}
          onClick={() => setWide(!wide)}
        >
          {wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button
          ref={close}
          className="icon"
          aria-label={t("关闭画布")}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="canvas-content">{children}</div>
    </aside>
  );
}
