/**
 * Conserve le titre tel que saisi (hors trim des espaces).
 * Ne force plus de majuscule/minuscule : l'utilisateur garde son casing.
 */
export function normalizeProjectName(name: string): string {
  return name.trim();
}
