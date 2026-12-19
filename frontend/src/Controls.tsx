import { forwardRef, useEffect, useId, useState, type InputHTMLAttributes, type MouseEvent } from "react";

// Native dialogs send backdrop clicks to the dialog itself, just like padding clicks.
export function dismissBackdrop(event: MouseEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget;
  if (event.target !== dialog || !event.detail) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX >= rect.right ||
      event.clientY < rect.top || event.clientY >= rect.bottom) {
    dialog.close();
  }
}

export function useDismissOutside(selector: string, dismiss: (panel: HTMLElement, escape: boolean) => void, trigger?: string) {
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (trigger && event.target instanceof Element && event.target.closest(trigger)) return;
      const panel = document.querySelector<HTMLElement>(selector);
      if (panel && !event.composedPath().includes(panel)) dismiss(panel, false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      const panel = document.querySelector<HTMLElement>(selector);
      if (panel) dismiss(panel, true);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [selector, dismiss, trigger]);
}

export function DeleteButton({ label, onClick }: {
  label: string; onClick: () => void;
}) {
  return <button type="button" className="trash" title={label} aria-label={label} onClick={onClick}>
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
    </svg>
  </button>;
}

type SuggestProps = InputHTMLAttributes<HTMLInputElement> & {
  field: string; options: string[]; value: string; change: (value: string) => void;
};
export const Suggest = forwardRef<HTMLInputElement, SuggestProps>(function Suggest(
  { field, options, value, change, ...props }, ref
) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = [...new Set(options)].filter(item => item.toLowerCase().includes(value.trim().toLowerCase())).slice(0, 6);
  const shown = !props["aria-invalid"] && open && matches.length > 0;
  const choose = (item: string) => { change(item); setOpen(false); setActive(-1); };
  return <span className="suggest">
    <input {...props} ref={ref} name={field} id={field + id} autoComplete="off" role="combobox"
      aria-expanded={shown} aria-autocomplete="list" aria-controls={shown ? id : undefined}
      aria-activedescendant={shown && matches[active] ? id + active : undefined}
      value={value} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onChange={e => { change(e.target.value); setActive(-1); setOpen(true); }}
      onKeyDown={e => {
        if (e.key === "Escape" && shown) {
          e.preventDefault();
          setOpen(false);
        } else if (matches.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
          e.preventDefault();
          setOpen(true);
          setActive(e.key === "ArrowDown" ? (active + 1) % matches.length : active <= 0 ? matches.length - 1 : active - 1);
        } else if (e.key === "Enter" && shown && matches[active]) {
          e.preventDefault();
          choose(matches[active]);
        }
      }} />
    {shown && <span role="listbox" id={id} className="suggest-list">
      {matches.map((item, i) => <span key={item} role="option" aria-selected={i === active} id={id + i}
        onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); choose(item); }}>{item}</span>)}
    </span>}
  </span>;
});
