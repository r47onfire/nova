export const TRANSFORM_VERSION_MANAGER_SYMBOL: unique symbol =
    Symbol("versionManager");

/**
 * Transform sync, the one mechanism: every pos/angle/scale/skew/parent change
 * stamps the object with a fresh, increasing version (nextTransformVersion). A
 * draw pass recomputes an object's cached matrix iff its stamp is newer than
 * the watermark (tvp) of the last completed pass, or an ancestor was recomputed
 * in this pass (parentUpdated propagates down, so children need no stamp of
 * their own when only the parent moved). At the end of the outermost pass,
 * updateLastTransformVersion advances the watermark to the newest stamp that
 * existed when the pass _started_, so a move made by a draw handler during the
 * pass keeps a stamp above the watermark and is picked up next frame instead of
 * being marked synced sight unseen.
 *
 * Assumes one tree is drawn per game (the current screen's root; suspended
 * screens neither tick nor move), since the watermark is game-wide.
 */
export class GameObjVersionManager {
    /** Tree index, assigned in draw order each pass. */
    ti = 0;
    /** Watermark: stamps <= tvp are already in the cached matrices. */
    tvp = 0;
    /** Next stamp to hand out. Stamps start at 1; 0 means never dirtied. */
    tvn = 1;
    /** Depth of nested drawTree calls (stencil subtrees); only 0 advances tvp. */
    passDepth = 0;
}

export const resetTreeIndex = (tvm: GameObjVersionManager) => {
    tvm.ti = 0;
};

export const nextTreeIndex = (tvm: GameObjVersionManager) => {
    return tvm.ti++;
};

export const nextTransformVersion = (tvm: GameObjVersionManager) => {
    return tvm.tvn++;
};

/** Newest stamp handed out so far; snapshot this at the start of a pass. */
export const lastTransformVersion = (tvm: GameObjVersionManager) => {
    return tvm.tvn - 1;
};

/**
 * Mark every stamp up to `through` (snapshotted at pass start, see
 * lastTransformVersion) as incorporated into the cached matrices.
 */
export const updateLastTransformVersion = (
    tvm: GameObjVersionManager,
    through: number = lastTransformVersion(tvm),
) => {
    if (through > tvm.tvp) tvm.tvp = through;
    return tvm.tvp;
};

export const transformNeedsUpdate = (
    tvm: GameObjVersionManager,
    version: number,
) => {
    return version > tvm.tvp;
};
