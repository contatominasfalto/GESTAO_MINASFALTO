import { forwardRef, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, HTMLAttributes } from "react";

export const TableViewport = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & { mobileCards?: boolean }>(
  function TableViewport({ children, className, style, mobileCards, tabIndex = 0, "aria-label": label, ...props }, ref) {
    const body = useRef<HTMLDivElement | null>(null);
    const tableId = useId();
    const [showGrid, setShowGrid] = useState(false);
    const [horizontal, setHorizontal] = useState({ max: 0, position: 0, thumb: 100 });
    const [vertical, setVertical] = useState({ max: 0, position: 0, thumb: 100 });

    useEffect(() => {
      const viewport = body.current;
      if (!viewport) return;
      const sync = () => {
        const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
        const position = Math.min(max, Math.max(0, Math.round(viewport.scrollLeft)));
        const thumb = viewport.scrollWidth ? 100 * viewport.clientWidth / viewport.scrollWidth : 100;
        setHorizontal(current => current.max === max && current.position === position && current.thumb === thumb
          ? current : { max, position, thumb });
        const maxY = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        const positionY = Math.min(maxY, Math.max(0, Math.round(viewport.scrollTop)));
        const thumbY = viewport.scrollHeight ? 100 * viewport.clientHeight / viewport.scrollHeight : 100;
        setVertical(current => current.max === maxY && current.position === positionY && current.thumb === thumbY
          ? current : { max: maxY, position: positionY, thumb: thumbY });
      };
      const observer = new ResizeObserver(sync);
      observer.observe(viewport);
      const table = viewport.querySelector("table");
      if (table) observer.observe(table);
      viewport.addEventListener("scroll", sync, { passive: true });
      sync();
      return () => {
        observer.disconnect();
        viewport.removeEventListener("scroll", sync);
      };
    }, [children]);

    return (
      <div className={`table-viewport ${mobileCards && !showGrid ? "table-viewport-cards" : ""} ${className ?? ""}`} style={style}>
        {mobileCards && (
          <button
            type="button"
            className="table-mobile-view"
            aria-controls={props.id ?? tableId}
            onClick={() => {
              body.current?.scrollTo(0, 0);
              setShowGrid(current => !current);
            }}
          >
            {showGrid ? "Ver em cartões" : "Ver grade e ordenação"}
          </button>
        )}
        <div className="table-viewport-scroll-area">
          <div
            {...props}
            id={props.id ?? tableId}
            className="table-viewport-body"
            tabIndex={tabIndex}
            aria-label={label}
            ref={element => {
              body.current = element;
              if (typeof ref === "function") ref(element);
              else if (ref) ref.current = element;
            }}
          >
            {children}
          </div>
          {vertical.max > 0 && (
            <input
              className="table-viewport-rail table-viewport-rail-vertical"
              type="range"
              min={0}
              max={vertical.max}
              value={vertical.position}
              style={{ "--table-thumb": `${vertical.thumb}%` } as CSSProperties}
              aria-label={label ? `Rolagem vertical: ${label}` : "Rolagem vertical da tabela"}
              aria-controls={props.id ?? tableId}
              onChange={event => {
                const position = event.currentTarget.valueAsNumber;
                if (body.current) body.current.scrollTop = position;
                setVertical(current => ({ ...current, position }));
              }}
            />
          )}
        </div>
        {horizontal.max > 0 && (
          <input
            className="table-viewport-rail"
            type="range"
            min={0}
            max={horizontal.max}
            value={horizontal.position}
            style={{ "--table-thumb": `${horizontal.thumb}%` } as CSSProperties}
            aria-label={label ? `Rolagem horizontal: ${label}` : "Rolagem horizontal da tabela"}
            aria-controls={props.id ?? tableId}
            onChange={event => {
              const position = event.currentTarget.valueAsNumber;
              if (body.current) body.current.scrollLeft = position;
              setHorizontal(current => ({ ...current, position }));
            }}
          />
        )}
      </div>
    );
  },
);
