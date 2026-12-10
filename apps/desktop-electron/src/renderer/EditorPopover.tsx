import { useStudioUiText } from "./studioUiText";
import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function EditorPopover({ label, ariaLabel = label, icon, children, className = "", closeOnAction = false, topLayer = false }: {
  label: string; ariaLabel?: string; icon?: ReactNode; children: ReactNode;
  className?: string; closeOnAction?: boolean; topLayer?: boolean;
}): React.ReactElement {
  const ui = useStudioUiText();
  const panelID = useId();
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (topLayer) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) ref.current?.removeAttribute("open");
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !ref.current?.open) return;
      event.preventDefault();
      event.stopPropagation();
      ref.current.removeAttribute("open");
      ref.current.querySelector("summary")?.focus();
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", escape, true);
    };
  }, [topLayer]);
  const trigger = <>{icon}<span>{ui(label)}</span><ChevronDown aria-hidden="true" size={12} /></>;
  function onAction(event: MouseEvent<HTMLDivElement>): void {
    if (!closeOnAction || !(event.target instanceof Element) || !event.target.closest("button")) return;
    if (topLayer) {
      event.currentTarget.hidePopover?.();
      return;
    }
    ref.current?.removeAttribute("open");
    ref.current?.querySelector("summary")?.focus();
  }
  // React's installed DOM types predate the native popover attributes.
  if (topLayer) return <div className={`editor-popover ${className}`}>
    <button type="button" className="editor-popover-trigger" aria-label={ui(ariaLabel)} {...{ popovertarget: panelID }}>
      {trigger}
    </button>
    <div id={panelID} className="editor-popover-content editor-popover-top-layer" {...{ popover: "auto" }} onClick={onAction}>
      {children}
    </div>
  </div>;
  return <details className={`editor-popover ${className}`} ref={ref}>
    <summary aria-label={ui(ariaLabel)}>{trigger}</summary>
    <div className="editor-popover-content" onClick={onAction}>{children}</div>
  </details>;
}
