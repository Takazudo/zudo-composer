export interface NavigationModel {
  providerId: string;
  modelId: string;
  label: string;
  kind: "collection" | "single";
  views: readonly { id: string; label: string }[];
}
export function preferenceStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}
