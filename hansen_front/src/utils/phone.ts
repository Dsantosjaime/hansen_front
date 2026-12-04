/** Découpe une suite de chiffres en paires : "0612345678" -> "06 12 34 56 78". */
function groupDigitPairs(digits: string): string {
  return digits.match(/\d{1,2}/g)?.join(" ") ?? digits;
}

/**
 * Affichage seul (la valeur stockée n'est pas modifiée) :
 * - 0612345678 / 06.12.34.56.78 -> 06 12 34 56 78
 * - +33612345678 / 0033612345678 / +33 (0)6… -> +33 6 12 34 56 78
 * - autre suite de chiffres -> paires
 * - autre indicatif (+44…) ou texte libre -> inchangé
 */
export function formatPhoneDisplay(value: string): string {
  const raw = value.trim();
  const compact = raw.replace(/[\s.\-/()]/g, "");

  // "0?" : accepte aussi la forme "+33 (0)6 12 34 56 78".
  const fr = /^(?:\+33|0033)0?(\d{9})$/.exec(compact);
  if (fr) return `+33 ${fr[1][0]} ${groupDigitPairs(fr[1].slice(1))}`;

  if (/^\d+$/.test(compact)) return groupDigitPairs(compact);

  return raw;
}
