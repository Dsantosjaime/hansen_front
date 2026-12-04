import React, {
  RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

/**
 * Calque flottant (web) ancré sous un élément : menu déroulant ou infobulle.
 *
 * Rendu dans document.body (portal) pour ne pas être coupé par les conteneurs
 * de la grille (overflow hidden / défilement). Position fixe calculée depuis
 * l'élément d'ancrage ; s'ouvre au-dessus s'il manque de place en dessous.
 */
type Props = {
  open: boolean;
  /** Élément d'ancrage (ref d'un View RN-web = élément DOM). */
  anchorRef: RefObject<any>;
  children: React.ReactNode;
  /**
   * Menu (true) : clic extérieur / Échap / défilement -> onClose.
   * Infobulle (false) : ne capte pas la souris.
   */
  interactive?: boolean;
  onClose?: () => void;
  /** Largeur max du calque (px). */
  maxWidth?: number;
};

const GAP = 4;
const VIEWPORT_MARGIN = 8;

type Position = { top: number; left: number; maxHeight: number };

export function Popover({
  open,
  anchorRef,
  children,
  interactive = true,
  onClose,
  maxWidth = 320,
}: Props) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<Position | null>(null);

  // Position : sous l'ancre, ou au-dessus si plus de place, recalée dans l'écran.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const anchor = anchorRef.current as HTMLElement | null;
    if (!anchor?.getBoundingClientRect) return;

    const place = () => {
      const r = anchor.getBoundingClientRect();
      const layer = layerRef.current;
      const h = layer?.offsetHeight ?? 0;
      const w = layer?.offsetWidth ?? 0;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const spaceBelow = vh - r.bottom - GAP - VIEWPORT_MARGIN;
      const spaceAbove = r.top - GAP - VIEWPORT_MARGIN;
      const below = h <= spaceBelow || spaceBelow >= spaceAbove;

      const top = below
        ? r.bottom + GAP
        : Math.max(VIEWPORT_MARGIN, r.top - GAP - h);
      const left = Math.min(
        Math.max(VIEWPORT_MARGIN, r.left),
        Math.max(VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN)
      );
      setPos({
        top,
        left,
        maxHeight: Math.max(120, below ? spaceBelow : spaceAbove),
      });
    };

    place();
    // 2e passe : la taille réelle du calque est connue après le 1er rendu.
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
    };
  }, [open, anchorRef]);

  // Fermeture (menu) : clic extérieur, Échap, défilement hors du calque.
  useEffect(() => {
    if (!open || !interactive || !onClose) return;

    const isInside = (target: EventTarget | null) => {
      const node = target as Node | null;
      if (!node) return false;
      return (
        !!layerRef.current?.contains(node) ||
        !!(anchorRef.current as HTMLElement | null)?.contains?.(node)
      );
    };

    const onMouseDown = (e: MouseEvent) => {
      if (!isInside(e.target)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onScroll = (e: Event) => {
      if (!layerRef.current?.contains(e.target as Node)) onClose();
    };

    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, interactive, onClose, anchorRef]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={layerRef}
      style={{
        position: "fixed",
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        maxWidth,
        maxHeight: pos?.maxHeight,
        overflowY: "auto",
        zIndex: 999999,
        // Invisible tant que la position n'est pas calculée (évite un saut).
        visibility: pos ? "visible" : "hidden",
        pointerEvents: interactive ? "auto" : "none",
      }}
    >
      {children}
    </div>,
    document.body
  );
}
