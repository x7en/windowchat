import { useEffect, useRef, useState, type KeyboardEvent } from "react";

/** H12: Custom listbox dropdown — replaces the native <select> which opens
 *  a dark popup on Android. Keyboard: Arrow keys, Home/End, Enter/Space,
 *  Esc, Tab, type-ahead. */

export interface ListboxOption {
  value: string;
  label: string;
}

interface ListboxProps {
  id: string;
  labelId?: string;
  options: ListboxOption[];
  value: string;
  onChange: (value: string) => void;
}

export function Listbox({ id, labelId, options, value, onChange }: ListboxProps) {
  const [open, setOpen] = useState(false);
  const [focusIdx, setFocusIdx] = useState(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === value),
    ),
  );
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (open && listRef.current) {
      const item = listRef.current.querySelector<HTMLElement>(`[data-idx="${focusIdx}"]`);
      item?.focus();
    }
  }, [open, focusIdx]);

  function close() {
    setOpen(false);
    btnRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const n = options.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setFocusIdx((i) => (i + 1) % n);
        break;
      case "ArrowUp":
        event.preventDefault();
        setFocusIdx((i) => (i - 1 + n) % n);
        break;
      case "Home":
        event.preventDefault();
        setFocusIdx(0);
        break;
      case "End":
        event.preventDefault();
        setFocusIdx(n - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        onChange(options[focusIdx].value);
        close();
        break;
      case "Escape":
        event.preventDefault();
        close();
        break;
      case "Tab":
        close();
        break;
      default: {
        // Type-ahead: jump to first option starting with the typed letter.
        const ch = event.key.toLowerCase();
        if (ch.length === 1 && /[a-z]/.test(ch)) {
          const idx = options.findIndex(
            (o, i) => i > focusIdx && o.label.toLowerCase().startsWith(ch),
          );
          if (idx >= 0) setFocusIdx(idx);
        }
        break;
      }
    }
  }

  return (
    <div className="wc-select">
      <button
        ref={btnRef}
        type="button"
        className="wc-select-btn"
        id={`${id}-btn`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={labelId ? `${labelId} ${id}-btn` : undefined}
        onClick={() => {
          setFocusIdx(
            Math.max(
              0,
              options.findIndex((o) => o.value === value),
            ),
          );
          setOpen((o) => !o);
        }}
      >
        <span className="wc-select-val">{selected?.label ?? "—"}</span>
        <span className="wc-select-arrow" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <ul
          ref={listRef}
          className="wc-listbox"
          id={`${id}-list`}
          role="listbox"
          tabIndex={-1}
          aria-labelledby={labelId}
          onKeyDown={handleKeyDown}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) close();
          }}
        >
          {options.map((opt, i) => (
            <li
              key={opt.value}
              role="option"
              data-idx={i}
              className={`wc-opt ${opt.value === value ? "wc-opt-selected" : ""}`}
              aria-selected={opt.value === value}
              tabIndex={-1}
              onClick={() => {
                onChange(opt.value);
                close();
              }}
            >
              <span>{opt.label}</span>
              {opt.value === value ? (
                <span className="wc-opt-check" aria-hidden="true">
                  ✓
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
