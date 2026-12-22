/**
 * Notes du mode Call datées automatiquement.
 *
 * Le texte ajouté À LA FIN de la note est préfixé par la date du jour :
 *   - note vide :      « 16/12/2026 - Client nous consultera… »
 *   - note existante : « <ancienne note>\n16/12/2026 - <texte ajouté> »
 *
 * Aucune date si le texte a été modifié ailleurs qu'à la fin (correction,
 * suppression d'une date…) ou si rien n'a été ajouté. La date fait ensuite
 * partie du texte : l'utilisateur peut la modifier ou la supprimer.
 */

/** Date du jour (Paris) au format JJ/MM/AAAA. */
export function noteDateFR(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Paris",
  }).format(now);
}

/**
 * Note à enregistrer : `next` avec la date insérée devant le texte ajouté à la
 * fin de `previous` (la note avant modification).
 */
export function withNoteDate(
  previous: string | null | undefined,
  next: string,
  now: Date = new Date()
): string {
  const prev = previous ?? "";
  if (next === prev || !next.startsWith(prev)) return next;

  const added = next.slice(prev.length).replace(/^\s+/, "");
  if (!added.trim()) return next;

  const stamp = `${noteDateFR(now)} - `;
  // Déjà daté (saisi à la main, ou enregistré deux fois).
  if (added.startsWith(stamp)) return next;

  const base = prev.replace(/\s+$/, "");
  return base ? `${base}\n${stamp}${added}` : `${stamp}${added}`;
}
