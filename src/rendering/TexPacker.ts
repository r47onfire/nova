import {
    Quad,
    Quad_scale,
    Rect,
    Rect_collides_Rect,
    Vec2,
} from "@r47onfire/game-math";
import { floor } from "lib0/math";
import { values } from "lib0/object";
import type { Renderer } from "./Renderer";
import { TexFilter, Texture } from "./Texture";

type ImageSource = Exclude<TexImageSource, VideoFrame>;

const drawImageSourceAt = (
    c2d: CanvasRenderingContext2D,
    src: ImageSource,
    atX: number,
    atY: number,
    cutX: number,
    cutY: number,
    cutWidth: number,
    cutHeight: number,
) => {
    if (src instanceof ImageData) {
        c2d.putImageData(src, atX, atY, cutX, cutY, cutWidth, cutHeight);
    } else {
        c2d.drawImage(
            src,
            cutX,
            cutY,
            cutWidth,
            cutHeight,
            atX,
            atY,
            cutWidth,
            cutHeight,
        );
    }
};

/** One packed image; id is assigned by the TexPacker counter. */
export class TexRegion {
    constructor(
        public tex: Texture,
        public quad: Quad,
        public id: number,
    ) {}
    get w(): number {
        return this.quad.w * this.tex.w;
    }
    get h(): number {
        return this.quad.h * this.tex.h;
    }
}

class TexMap {
    constructor(
        public tex: Texture,
        public el: HTMLCanvasElement,
        public ctx: CanvasRenderingContext2D,
    ) {}
    hg = new PackerHashGrid();
    fch: RectNode | undefined = undefined;
    fct: RectNode | undefined = undefined;
    addRect(node: RectNode) {
        if (this.fch === undefined) {
            this.fch = this.fct = node;
            node.prev = undefined;
            node.next = undefined;
        } else {
            node.prev = undefined;
            node.next = this.fch;
            this.fch!.prev = node;
            this.fch = node;
        }
    }
    removeRect(node: RectNode) {
        if (node.prev) {
            node.prev.next = node.next;
        } else {
            this.fch = node.next;
        }

        if (node.next) {
            node.next.prev = node.prev;
        } else {
            this.fct = node.prev;
        }
        node.next = node.prev = undefined;
    }
    isInFreelist(node: RectNode) {
        return (
            node.prev !== undefined ||
            node.next !== undefined ||
            this.fch === node
        );
    }
}

interface RectNode {
    id: number;
    rect: Rect;
    tex: Texture;
    parent?: RectNode;
    childTR?: RectNode;
    childBL?: RectNode;
    prev?: RectNode;
    next?: RectNode;
}

class PackerHashGrid {
    private g: Partial<Record<string, Set<RectNode>>> = {};

    constructor(private c = 64) {}

    insert(node: RectNode) {
        const {
            rect: {
                pos: { x, y },
                width,
                height,
            },
        } = node;
        const cs = this.c;
        // Get all cells the rectangle overlaps
        const minCellX = floor(x / cs);
        const minCellY = floor(y / cs);
        const maxCellX = floor((x + width) / cs);
        const maxCellY = floor((y + height) / cs);

        for (let x = minCellX; x <= maxCellX; x++) {
            for (let y = minCellY; y <= maxCellY; y++) {
                (this.g[`${x},${y}`] ??= new Set()).add(node);
            }
        }
    }

    remove(node: RectNode) {
        const {
            rect: {
                pos: { x, y },
                width,
                height,
            },
        } = node;
        const cs = this.c;
        // Get all cells the rectangle overlaps
        const minCellX = floor(x / cs);
        const minCellY = floor(y / cs);
        const maxCellX = floor((x + width) / cs);
        const maxCellY = floor((y + height) / cs);

        for (let x = minCellX; x <= maxCellX; x++) {
            for (let y = minCellY; y <= maxCellY; y++) {
                this.g[`${x},${y}`]?.delete(node);
            }
        }
    }

    _fitCheck(rect: Rect): boolean {
        const {
            pos: { x, y },
            width,
            height,
        } = rect;
        const cs = this.c;
        // Get all cells the rectangle overlaps
        const minCellX = floor(x / cs);
        const minCellY = floor(y / cs);
        const maxCellX = floor((x + width) / cs);
        const maxCellY = floor((y + height) / cs);

        let fits = true;
        for (let x = minCellX; x <= maxCellX && fits; x++) {
            for (let y = minCellY; y <= maxCellY && fits; y++) {
                this.g[`${x},${y}`]?.forEach((node) => {
                    if (fits && Rect_collides_Rect(rect, node.rect, false))
                        fits = false;
                });
            }
        }
        return fits;
    }
}

class FilterTexPacker {
    _textures: Texture[] = [];
    #big: TexRegion[] = [];
    #used = new Map<number, RectNode>();
    #curMap!: TexMap;
    #tex2Map = new Map<Texture, TexMap>();

    #packer: TexPacker;
    #filter: TexFilter;
    #gfx: Renderer;
    #width: number;
    #height: number;
    #padding: number;

    constructor(
        packer: TexPacker,
        filter: TexFilter,
        gfx: Renderer,
        width: number,
        height: number,
        padding: number,
    ) {
        this.#packer = packer;
        this.#filter = filter;
        this.#gfx = gfx;
        this.#width = width;
        this.#height = height;
        this.#padding = padding;
        this.#newTexture();
    }

    #dirty = false;
    #newTexture(): TexMap {
        this.sync();
        const el = document.createElement("canvas");
        el.width = this.#width;
        el.height = this.#height;
        const tex = Texture.fromImage(this.#gfx, el, this.#filter);
        this._textures.push(tex);

        const ctx = el.getContext("2d");
        if (!ctx) throw new Error("Failed to get 2d context");

        this.#tex2Map.set(tex, (this.#curMap = new TexMap(tex, el, ctx)));
        return this.#curMap;
    }
    sync() {
        if (this.#dirty) {
            this.#curMap.tex.update(this.#curMap.el);
            this.#dirty = false;
        }
    }

    addSingle(img: ImageSource): TexRegion {
        const f = this.#packer._saveRegion(
            this,
            Texture.fromImage(this.#gfx, img, this.#filter),
            new Quad(0, 0, 1, 1),
        );
        this.#big.push(f);
        return f;
    }

    _blit(
        img: ImageSource,
        x: number,
        y: number,
        chopX: number,
        chopY: number,
        imgWidth: number,
        imgHeight: number,
    ) {
        const m = this.#curMap;
        drawImageSourceAt(m.ctx, img, x, y, chopX, chopY, imgWidth, imgHeight);
        this.#dirty = true;
    }

    add(img: ImageSource, chopQuad: Quad | undefined): TexRegion {
        const imgWidth = img.width * (chopQuad?.w ?? 1);
        const imgHeight = img.height * (chopQuad?.h ?? 1);
        const chopX = img.width * (chopQuad?.x ?? 0);
        const chopY = img.height * (chopQuad?.y ?? 0);
        const pad = this.#padding;
        const paddedWidth = imgWidth + pad;
        const paddedHeight = imgHeight + pad;
        let m = this.#curMap;
        let { el: curEl, tex: curTex } = m;

        const maxX = curEl.width,
            maxY = curEl.height;
        const rectToAdd = new Rect(
            new Vec2(),
            new Vec2(paddedWidth, paddedHeight),
        );
        const p = rectToAdd.pos;

        if (paddedWidth > maxX || paddedHeight > maxY) {
            // No chance of ever fitting.
            return this.addSingle(img);
        }

        // find position
        let x = pad,
            y = pad;
        const doesitfit = () => {
            // goes offscreen?
            if (x + paddedWidth > maxX || y + paddedHeight > maxY) return false;
            // try it
            p.x = x;
            p.y = y;
            return m.hg._fitCheck(rectToAdd);
        };

        // initial check for (0, 0)
        let found = false,
            foundParentNode: RectNode | undefined,
            foundCornerIsTopRight: boolean;
        if (doesitfit()) {
            found = true;
        } else {
            for (let node = m.fch; node !== undefined; node = node.next) {
                const {
                    rect: { pos, width, height },
                    childBL,
                    childTR,
                } = node;
                if (!childTR) {
                    x = pos.x + width;
                    y = pos.y;
                    if (doesitfit()) {
                        foundParentNode = node;
                        found = foundCornerIsTopRight = true;
                        if (childBL) m.removeRect(node);
                        break;
                    }
                }
                // try below
                if (!childBL) {
                    x = pos.x;
                    y = pos.y + height;
                    if (doesitfit()) {
                        foundParentNode = node;
                        found = true;
                        foundCornerIsTopRight = false;
                        if (childTR) m.removeRect(node);
                        break;
                    }
                }
            }
        }

        // no room --> go to next texture and put at (pad, pad)
        if (!found) {
            x = y = p.x = p.y = pad;
            ({ tex: curTex, el: curEl } = m = this.#newTexture());
        }

        this._blit(img, x, y, chopX, chopY, imgWidth, imgHeight);

        const f = this.#packer._saveRegion(
            this,
            curTex,
            new Quad(x / maxX, y / maxY, imgWidth / maxX, imgHeight / maxY),
        );

        const newNode: RectNode = {
            id: f.id,
            rect: rectToAdd,
            tex: curTex,
            parent: foundParentNode,
        };

        if (foundParentNode) {
            foundParentNode[foundCornerIsTopRight! ? "childTR" : "childBL"] =
                newNode;
        }

        this.#used.set(f.id, newNode);
        m.hg.insert(newNode);
        m.addRect(newNode);

        return f;
    }
    addPrepacked(img: ImageSource, frames: Quad[]): TexRegion[] {
        const main = this.add(img, undefined);
        return frames.map((frame) =>
            this.#packer._saveRegion(
                this,
                main.tex,
                Quad_scale(main.quad, frame),
            ),
        );
    }
    free() {
        this._textures.forEach((tex) => tex.free());
        this.#big.forEach((f) => f.tex.free());
        this.#used.clear();
        this.#big = [];
    }
    remove(packerId: number) {
        const node = this.#used.get(packerId);

        if (!node) {
            const big = this.#big.findIndex((f) => f.id === packerId);
            if (big < 0) {
                throw new Error(
                    "Image not found in packer (was this loaded via a prepacked spritesheet?)",
                );
            }
            this.#big.splice(big, 1)[0]!.tex.free();
            return;
        }

        const {
            rect: {
                pos: { x, y },
                width,
                height,
            },
            tex,
        } = node;
        const m = this.#tex2Map.get(tex)!;
        m.ctx.clearRect(x, y, width, height);

        m.hg.remove(node);
        if (m.isInFreelist(node)) m.removeRect(node);

        // free parent corner
        const parent = node.parent;
        if (parent) {
            if (parent.childTR === node) {
                parent.childTR = undefined;
            }
            if (parent.childBL === node) {
                parent.childBL = undefined;
            }
            if (!m.isInFreelist(parent)) m.addRect(parent);
        }

        this.#used.delete(packerId);
        this.#dirty = true;
    }
}

export class TexPacker {
    packers: Partial<Record<TexFilter, FilterTexPacker>> = {};
    last = 0;
    idsToPackers: Record<number, FilterTexPacker> = {};
    #gfx: Renderer;
    #width: number;
    #height: number;
    #padding: number;
    constructor(gfx: Renderer, width: number, height: number, padding: number) {
        this.#gfx = gfx;
        this.#width = width;
        this.#height = height;
        this.#padding = padding;
    }
    getPacker(filter: TexFilter): FilterTexPacker {
        return (this.packers[filter] ??= new FilterTexPacker(
            this,
            filter,
            this.#gfx,
            this.#width,
            this.#height,
            this.#padding,
        ));
    }
    _saveRegion(packer: FilterTexPacker, tex: Texture, quad: Quad): TexRegion {
        const id = this.last++;
        this.idsToPackers[id] = packer;
        return new TexRegion(tex, quad, id);
    }
    add(img: ImageSource, filter: TexFilter, chopQuad?: Quad): TexRegion {
        return this.getPacker(filter).add(img, chopQuad);
    }
    addPrepacked(
        img: ImageSource,
        filter: TexFilter,
        frames: Quad[],
    ): TexRegion[] {
        return this.getPacker(filter).addPrepacked(img, frames);
    }
    // create a image with a single texture
    addSingle(img: ImageSource, filter: TexFilter): TexRegion {
        return this.getPacker(filter).addSingle(img);
    }
    sync() {
        values(this.packers).forEach((p) => p!.sync());
    }
    remove(id: number) {
        this.idsToPackers[id]?.remove(id);
        delete this.idsToPackers[id];
    }
    free() {
        values(this.packers).forEach((p) => p!.free());
        this.packers = {};
    }
}
