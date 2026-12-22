/**
 * Small persistent record for an installed mod: where to download it from. The
 * cached mod files themselves live in OPFS/IndexedDB; this is just the index.
 */
export interface ModRecord {
    /** URL or other source the mod can be (re)downloaded from. */
    source: string;
    version?: string;
    enabled?: boolean;
}
