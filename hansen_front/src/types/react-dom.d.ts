// Types minimaux de react-dom (le paquet @types/react-dom n'est pas installé).
// Seul createPortal est utilisé (src/components/ui/Popover.tsx, web).
declare module "react-dom" {
  import type { ReactNode, ReactPortal } from "react";

  export function createPortal(
    children: ReactNode,
    container: Element | DocumentFragment,
    key?: string | null
  ): ReactPortal;
}
