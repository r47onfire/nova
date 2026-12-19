import {
    clamp,
    Color,
    COLOR_BLACK,
    M23_IDENTITY,
    M4_IDENTITY,
    Mat23,
    Mat23_copyFrom,
    Mat23_rotateSelf,
    Mat23_scaleSelfV,
    Mat23_transformPointV_m,
    Mat23_translateSelfV,
    Mat4,
    Quad,
    Quad_UNIT,
    Vec2,
    Vec2_set,
} from "@r47onfire/game-math";
import { from, last } from "lib0/array";
import { isNumber } from "lib0/function";
import { abs, ceil, max, min } from "lib0/math";
import Nova from "..";
import { Registry } from "../registry";
import { deepEqual, SCRATCH_POINT } from "../utils";
import { FrameBuffer } from "./FrameBuffer";
import { DefaultVertex, Mesh } from "./Mesh";
import { PolygonMesh } from "./meshes";
import { RenderModifiers } from "./RenderModifiers";
import {
    BlendMode,
    createShaderFromDefaultTemplate,
    Shader,
    UniformEntry,
    UniformType,
} from "./Shader";
import { Font, Sprite, spriteHeight, SpriteID, spriteWidth } from "./Sprite";
import { Stencil } from "./stencil";
import { TexFilter, Texture, TexWrapMode } from "./Texture";
import { VertexParameter } from "./vertex";

export interface RendererEvents {
    resize: void;
}

/** Options for setting up the renderer */
export interface RendererOptions {
    /**
     * The number of screen pixels for every CSS pixel. For best performance
     * don't go over 2.
     *
     * @default min(window.devicePixelRatio, 2)
     */
    pixelDensity?: number;
    /**
     * The number of times to scale down the screen, for pixel art style
     * rendering. This is applied on top of the pixel density, so a scale of 2
     * with a pixel density of 2 would make each game pixel equal to 4x4 screen
     * pixels.
     *
     * @default 1
     */
    scale?: number;
    /**
     * The container to inject the `<canvas>` into. If it is the `<body>` some
     * css is added to make it full-window.
     *
     * @default document.body
     */
    root?: HTMLElement;
    /**
     * Default filter to use for textures
     *
     * @default TexFilter.NEAREST
     */
    texFilter?: TexFilter;
    /** Background color to clear to */
    background?: Color;
}

export enum StackKind {
    TEXTURE_2D,
    VAO,
    FRAME_BUFFER,
    RENDER_BUFFER,
    VIEWPORT,
    SHADER_PROGRAM,
}

export const enum InternalTexture {
    SCREEN,
}

type StackElementType<T extends StackKind> = {
    [StackKind.TEXTURE_2D]: WebGLTexture;
    [StackKind.VAO]: WebGLVertexArrayObject;
    [StackKind.FRAME_BUFFER]: WebGLFramebuffer;
    [StackKind.RENDER_BUFFER]: WebGLRenderbuffer;
    [StackKind.VIEWPORT]: { x: number; y: number; w: number; h: number };
    [StackKind.SHADER_PROGRAM]: WebGLProgram;
}[T];

/** Options common to the drawXXX methods on {@link Renderer}. */
export interface DrawOpt extends RenderModifiers {
    /** Position the shape is drawn at. Default is the origin. */
    pos?: Vec2;
    /** Scale factor, uniform or per-axis. */
    scale?: number | Vec2;
    /** Rotation in degrees, around `pos`. */
    angle?: number;
    /**
     * Which point of the shape `pos` refers to within the bounding box, -1..1
     * per axis (-1,-1 is topleft, 0,0 is center). Default depends on the shape:
     * topleft for rect/sprite, center for circle/ellipse.
     */
    anchor?: Vec2;
}

export interface OutlineOpt {
    width: number;
    color?: Color;
}

export interface DrawRectOpt extends DrawOpt {
    width: number;
    height: number;
    /** Default true; false draws only the outline. */
    fill?: boolean;
    outline?: OutlineOpt;
}

export interface DrawCircleOpt extends DrawOpt {
    radius: number;
    fill?: boolean;
    outline?: OutlineOpt;
    /** Perimeter segments. Default scales with the radius. */
    segments?: number;
}

export interface DrawEllipseOpt extends DrawOpt {
    radiusX: number;
    radiusY: number;
    fill?: boolean;
    outline?: OutlineOpt;
    segments?: number;
}

export interface DrawTriangleOpt extends DrawOpt {
    p1: Vec2;
    p2: Vec2;
    p3: Vec2;
    fill?: boolean;
    outline?: OutlineOpt;
}

export interface DrawPolygonOpt extends DrawOpt {
    pts: Vec2[];
    fill?: boolean;
    outline?: OutlineOpt;
}

export interface DrawLineOpt extends DrawOpt {
    p1: Vec2;
    p2: Vec2;
    width?: number;
}

export interface DrawLinesOpt extends DrawOpt {
    pts: Vec2[];
    width?: number;
    /** Connect the last point back to the first. */
    closed?: boolean;
}

export interface DrawSpriteOpt extends DrawOpt {
    sprite: SpriteID;
    /** Drawn size in pixels; default is the sprite's own size. */
    width?: number;
    height?: number;
    flipX?: boolean;
    flipY?: boolean;
}

export interface DrawUVQuadOpt extends DrawOpt {
    width: number;
    height: number;
    /** Sprite whose texture is sampled. */
    sprite: SpriteID;
    /** Sub-rectangle of the sprite to sample, in 0..1 sprite space. */
    quad: Quad;
}

/** Encompasses all of the gfx stuff as well as render batching */
export class Renderer {
    readonly canvas: HTMLCanvasElement;
    readonly gl: WebGL2RenderingContext;
    #pixelDensity: number;
    #scale: number;
    #cleanups: (() => void)[] = [];
    readonly defTexFilter: TexFilter;
    #stacks: Partial<{ [k in StackKind]: StackElementType<k>[] }> = {};
    #setFuncs: { [k in StackKind]: (el: StackElementType<k> | null) => void };
    #defaultShader: Shader<(typeof this)["defaultVertexFormat"]>;
    #camMatrix: Mat4 = M4_IDENTITY;
    #namedShaders = new Map<string, Shader<any>>();
    #internalTextures: Partial<Record<InternalTexture, Sprite>> = {};
    #frameBuffer!: FrameBuffer;
    #width = -1;
    #height = -1;
    #didResize = false;
    #canvasScaleX = -1;
    #canvasScaleY = -1;
    #resizeObserver: ResizeObserver;
    backgroundColor: Color;
    #game: Nova;
    /**
     * Packed sprites, keyed `${gameId}:sprite`. The texture packer registers
     * entries here; glyphs of a font are sprites keyed `<font id>/<unicode
     * codepoint>`.
     */
    readonly sprites: Registry<Sprite>;
    /** Fonts, keyed `${gameId}:font`. */
    readonly fonts: Registry<Font>;
    readonly defaultVertexFormat = [
        new VertexParameter("a_pos", ["x", "y", "z"], 0, (data) => {
            Vec2_set(SCRATCH_POINT, data[0], data[1]);
            Mat23_transformPointV_m(
                this.#transform,
                SCRATCH_POINT,
                SCRATCH_POINT,
            );
            data[0] = SCRATCH_POINT.x;
            data[1] = SCRATCH_POINT.y;
        }),
        new VertexParameter(
            "a_uv",
            ["u", "v"],
            Infinity, // inf == OOB, for primitives that don't set uv
            (data, _mod, quad) => {
                data[0] = quad.x + data[0] * quad.w;
                data[1] = quad.y + data[1] * quad.h;
            },
        ),
        new VertexParameter(
            "a_color",
            ["r", "g", "b", "a"],
            [255, 255, 255, 1],
            (data, { color, opacity }) => {
                if (color) {
                    // Multiply the two
                    data[0] *= color.r / 255;
                    data[1] *= color.g / 255;
                    data[2] *= color.b / 255;
                }
                // and then normalize to 0-1
                data[0] /= 255;
                data[1] /= 255;
                data[2] /= 255;
                // Opacity is already normalized to 0-1
                if (opacity !== undefined) data[3] *= opacity;
            },
        ),
    ] as const;
    constructor(game: Nova<any, any, any>, options: RendererOptions) {
        this.#game = game;
        this.sprites = game.rr.createBuiltin<Sprite>("sprite", {
            synced: true,
        });
        this.fonts = game.rr.createBuiltin<Font>("font", { synced: true });
        this.#pixelDensity = options.pixelDensity ?? min(devicePixelRatio, 2);
        this.#scale = options.scale ?? 1;
        this.defTexFilter = options.texFilter ?? TexFilter.NEAREST;
        const root = options.root ?? document.body;

        if (root === document.body) {
            root.style.cssText = "width:100%;height:100%;margin:0";
            document.documentElement.style.cssText = "width:100%;height:100%";
        }

        const canvas = (this.canvas = document.createElement("canvas"));
        root.append(canvas);

        // Crisp: chrome only supports pixelated and firefox only supports crisp-edges
        canvas.style.cssText =
            "outline:none;cursor:default;width:100%;height:100%;image-rendering:pixelated;image-rendering:crisp-edges";

        // Makes canvas focusable
        canvas.tabIndex = 0;

        // Get context
        const gl = canvas.getContext("webgl2", {
            antialias: true,
            depth: true,
            stencil: true,
            alpha: true,
            preserveDrawingBuffer: true,
        });
        if (!gl) {
            throw new Error("WebGL 2 not supported (what?!)");
        }
        this.gl = gl;
        const { TEXTURE_2D, FRAMEBUFFER, RENDERBUFFER, DITHER } = gl;
        gl.enable(DITHER);

        this.#setFuncs = {
            [StackKind.TEXTURE_2D](tex) {
                gl.bindTexture(TEXTURE_2D, tex);
            },
            [StackKind.VAO](vao) {
                gl.bindVertexArray(vao);
            },
            [StackKind.FRAME_BUFFER](fb) {
                gl.bindFramebuffer(FRAMEBUFFER, fb);
            },
            [StackKind.RENDER_BUFFER](rb) {
                gl.bindRenderbuffer(RENDERBUFFER, rb);
            },
            [StackKind.VIEWPORT](vp) {
                if (!vp) return;
                const { x, y, w, h } = vp;
                gl.viewport(x, y, w, h);
            },
            [StackKind.SHADER_PROGRAM](sh) {
                gl.useProgram(sh);
            },
        };

        this.#defaultShader = createShaderFromDefaultTemplate(
            this,
            null,
            null,
            2048 * 8,
            2048 * 6,
        );

        const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;

        this.push(StackKind.VIEWPORT, { x: 0, y: 0, w, h });

        let { offsetWidth: lastWidth, offsetHeight: lastHeight } = canvas;
        (this.#resizeObserver = new ResizeObserver((_) => {
            if (
                lastWidth === canvas.offsetWidth &&
                lastHeight === canvas.offsetHeight
            )
                return;
            lastWidth = canvas.offsetWidth;
            lastHeight = canvas.offsetHeight;
            this.#resizeFrameBuffer();
        })).observe(canvas);

        this.backgroundColor = options.background ?? COLOR_BLACK;

        this.#resizeFrameBuffer();
    }
    #resizeFrameBuffer() {
        const canvas = this.canvas,
            pixelDensity = this.#pixelDensity,
            scale = this.#scale;
        canvas.width = canvas.offsetWidth * pixelDensity;
        canvas.height = canvas.offsetHeight * pixelDensity;
        this.#canvasScaleX = canvas.width / pixelDensity / canvas.offsetWidth;
        this.#canvasScaleY = canvas.height / pixelDensity / canvas.offsetHeight;
        const { drawingBufferWidth: w, drawingBufferHeight: h } = this.gl;
        this.#frameBuffer?.free();
        const fbTex = new Texture(
            this,
            w,
            h,
            TexFilter.NEAREST,
            TexWrapMode.CLAMP,
        );
        this.#internalTextures[InternalTexture.SCREEN] = {
            tex: fbTex,
            quad: new Quad(0, 0, 1, 1),
        };
        this.#frameBuffer = new FrameBuffer(this, fbTex);
        this.#width = canvas.offsetWidth / scale;
        this.#height = canvas.offsetHeight / scale;
        this.#didResize = true;
    }
    push<K extends StackKind>(kind: K, entry: StackElementType<K>) {
        (this.#stacks[kind] ??= [] as any[]).push(entry);
        this.#setFuncs[kind](entry);
    }
    pop<K extends StackKind>(kind: K) {
        const stack = (this.#stacks[kind] ??= [] as any[]);
        stack.pop();
        this.#setFuncs[kind](last(stack) ?? null);
    }
    get<K extends StackKind>(kind: K): StackElementType<K> {
        const s = this.#stacks[kind];
        if (!s || !s.length)
            throw new Error("stack " + StackKind[kind] + " is empty");
        return last(s);
    }
    // Private counter
    #drawCalls = 0;
    // Public mirror
    lastDrawCalls = 0;
    #transformStack = from({ length: 32 }, () => new Mat23());
    #transformStackIndex = 0;
    #transform = new Mat23();
    get transform(): Mat23 {
        return this.#transform;
    }
    set transform(m: Mat23) {
        Mat23_copyFrom(this.#transform, m);
    }
    #startFrame() {
        const gl = this.gl;
        const { r, g, b } = this.backgroundColor;
        gl.clearColor(r, g, b, 1);
        // clear screen
        gl.clear(gl.COLOR_BUFFER_BIT);
        // clear framebuffer
        this.#frameBuffer.bind();
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.#drawCalls = 0;
        // Clear active transform
        this.#transformStackIndex = 0;
        // Use setter so it copies into a mutable matrix
        this.transform = M23_IDENTITY;
        if (this.#didResize) {
            this.#didResize = false;
            this.#game.emit("resize");
        }
    }
    #endFrame() {
        this.#flush();
        this.lastDrawCalls = this.#drawCalls;
        this.#frameBuffer.unbind();
        const gl = this.gl;
        const { drawingBufferWidth, drawingBufferHeight } = gl;
        gl.viewport(0, 0, drawingBufferWidth, drawingBufferHeight);
        // Draw post effect shader(s)
        const w = this.#width,
            h = this.#height;
        this.drawMesh(
            new Mesh(
                this.defaultVertexFormat,
                [
                    { x: 0, y: 0, u: 0, v: 1 }, // topleft
                    { x: w, y: 0, u: 1, v: 1 }, // topright
                    { x: w, y: h, u: 1, v: 0 }, // bottomright
                    { x: 0, y: h, u: 0, v: 0 }, // bottomleft
                ],
                [0, 1, 3, 1, 2, 3],
                {
                    tex: InternalTexture.SCREEN,
                    // TODO: put postEffect shader in here
                    fixed: true,
                },
            ),
        );
        this.#flush();
    }
    doFrame(frameCb: () => void) {
        this.#startFrame();
        try {
            frameCb();
        } finally {
            this.#endFrame();
        }
    }
    /** Resolve a texture name: internal textures first, then sprites. */
    #spriteFor(tex: string | InternalTexture | undefined): Sprite | undefined {
        if (tex === undefined) return undefined;
        return (
            this.#internalTextures[tex as InternalTexture] ??
            this.sprites.get(tex as SpriteID)
        );
    }
    #sameGPUTexture(
        a: string | InternalTexture | undefined,
        b: string | InternalTexture | undefined,
    ) {
        const ta = this.#spriteFor(a);
        const tb = this.#spriteFor(b);
        if (!ta || !tb) return ta === tb;
        return ta.tex === tb.tex;
    }
    #sameMeshFormat(mesh: Mesh<any>) {
        const am = mesh.mod,
            bm = this.#queuedMod;
        return (
            am.fixed === bm.fixed &&
            am.shader === bm.shader &&
            am.blend === bm.blend &&
            this.#sameGPUTexture(am.tex, bm.tex) &&
            deepEqual(am.uniforms, bm.uniforms) &&
            deepEqual(mesh.format, this.#queuedFormat)
        );
    }
    // Snapshot of the queued batch's format/mod. A snapshot, not the mesh
    // itself: scratch meshes are reused with mutated mods between draws.
    #queuedFormat: Mesh<any>["format"] | null = null;
    #queuedMod: RenderModifiers = {};
    #dataScratch: number[] = [];
    #vertexDataQueue: number[] = [];
    #indexQueue: number[] = [];
    #chunkLengthsQueue: [vertices: number, indices: number][] = [];
    #chunkPool: [vertices: number, indices: number][] = [];
    drawMesh(mesh: Mesh<any>) {
        mesh.update();
        const { vertices, indices, format, mod } = mesh;
        if (!(vertices.length && indices.length)) return;
        // If it's the same everything, just append to the current queue
        // Otherwise, flush and start a new one
        if (this.#queuedFormat && !this.#sameMeshFormat(mesh)) this.#flush();
        this.#queuedFormat = format;
        const queuedMod = this.#queuedMod;
        queuedMod.tex = mod.tex;
        queuedMod.color = mod.color;
        queuedMod.opacity = mod.opacity;
        queuedMod.shader = mod.shader;
        queuedMod.uniforms = mod.uniforms;
        queuedMod.blend = mod.blend;
        queuedMod.fixed = mod.fixed;
        const texQuad = this.#spriteFor(mod.tex)?.quad ?? Quad_UNIT;
        const startVLength = this.#vertexDataQueue.length;
        const data = this.#dataScratch;
        data.length = 0;
        for (let v = 0; v < vertices.length; v++) {
            const vertex = vertices[v]!;
            for (let p = 0; p < format.length; p++) {
                const { fields, fill, transform } = format[p]!;
                for (var i = 0; i < fields.length; i++) {
                    const field = fields[i]!;
                    data.push(
                        vertex[field] ??
                            (isNumber(fill) ? fill : (fill?.[i] ?? 0)),
                    );
                }
                transform?.(data, mod, texQuad);
                for (var i = 0; i < data.length; i++)
                    this.#vertexDataQueue.push(data[i]!);
                data.length = 0;
            }
        }
        for (let i = 0; i < indices.length; i++)
            this.#indexQueue.push(indices[i]!);
        const chunkIndex = this.#chunkLengthsQueue.length;
        const chunk = (this.#chunkPool[chunkIndex] ??= [0, 0]);
        chunk[0] = this.#vertexDataQueue.length - startVLength;
        chunk[1] = indices.length;
        this.#chunkLengthsQueue.push(chunk);
    }
    #verticesChunk: number[] = [];
    #indicesChunk: number[] = [];
    #screensize = new Vec2();
    #flushUniforms: Record<string, UniformEntry> = {};
    #flush() {
        if (!this.#queuedFormat) return;
        if (!this.#indexQueue.length || !this.#vertexDataQueue.length) return;
        const gl = this.gl;
        const {
            ARRAY_BUFFER,
            ELEMENT_ARRAY_BUFFER,
            TRIANGLES,
            UNSIGNED_SHORT,
        } = gl;
        const format = this.#queuedFormat;
        const { shader, tex, fixed, uniforms, blend } = this.#queuedMod;
        const theShader =
            this.#namedShaders.get(shader!) ?? this.#defaultShader;
        if (!deepEqual(format, theShader.vFmt)) {
            throw new Error(
                "Mesh vertex format and shader vertex format are different",
            );
        }
        const theTexture = this.#spriteFor(tex)?.tex;
        theShader.bind();
        if (uniforms) theShader.send(uniforms);
        Vec2_set(this.#screensize, this.#width, this.#height);
        const flushUniforms = this.#flushUniforms;
        flushUniforms.screensize = [UniformType.VEC2, this.#screensize];
        flushUniforms.camera = [
            UniformType.MAT4,
            fixed ? M4_IDENTITY : this.#camMatrix,
        ];
        flushUniforms.transform = [UniformType.MAT4, M4_IDENTITY];
        flushUniforms.view = [UniformType.MAT4, M4_IDENTITY];
        flushUniforms.u_tex = [UniformType.INT, 0];
        theShader.send(flushUniforms);
        theTexture?.bind();
        this.#setBlend(blend ?? BlendMode.NORMAL);
        const { maxVert: maxVertices, maxIndex: maxIndices } = theShader;
        const chunkLengths = this.#chunkLengthsQueue;
        const allVertices = this.#vertexDataQueue;
        const allIndices = this.#indexQueue;
        const verticesChunk = this.#verticesChunk;
        const indicesChunk = this.#indicesChunk;
        verticesChunk.length = indicesChunk.length = 0;
        let lengthsIndex = 0,
            verticesIndex = 0,
            indicesIndex = 0;
        for (; lengthsIndex < chunkLengths.length;) {
            // get chunks until we're about to be longer than the max allowed by the shader
            for (; lengthsIndex < chunkLengths.length; lengthsIndex++) {
                const ls = chunkLengths[lengthsIndex]!,
                    vLen = ls[0],
                    iLen = ls[1];
                if (
                    verticesChunk.length + vLen > maxVertices ||
                    indicesChunk.length + iLen > maxIndices
                )
                    break;
                const offset = verticesChunk.length / theShader.stride;
                for (var i = 0; i < vLen; i++) {
                    verticesChunk.push(allVertices[i + verticesIndex]!);
                }
                for (var i = 0; i < iLen; i++) {
                    indicesChunk.push(allIndices[i + indicesIndex]! + offset);
                }
                verticesIndex += vLen;
                indicesIndex += iLen;
            }
            gl.bufferSubData(ARRAY_BUFFER, 0, new Float32Array(verticesChunk));
            gl.bufferSubData(
                ELEMENT_ARRAY_BUFFER,
                0,
                new Uint16Array(indicesChunk),
            );
            gl.drawElements(TRIANGLES, indicesChunk.length, UNSIGNED_SHORT, 0);
            this.#drawCalls++;
            verticesChunk.length = indicesChunk.length = 0;
        }
        chunkLengths.length = allVertices.length = allIndices.length = 0;
        theTexture?.unbind();
        theShader.unbind();
        this.#queuedFormat = null;
    }
    #setBlend(blend: BlendMode) {
        const gl = this.gl;
        const {
            ZERO,
            ONE,
            ONE_MINUS_DST_COLOR,
            ONE_MINUS_SRC_ALPHA,
            DST_COLOR,
        } = gl;
        const bf = (
            {
                [BlendMode.NORMAL]: [
                    ONE,
                    ONE_MINUS_SRC_ALPHA,
                    ONE,
                    ONE_MINUS_SRC_ALPHA,
                ],
                [BlendMode.ADD]: [ONE, ONE, ONE, ONE_MINUS_SRC_ALPHA],
                [BlendMode.MULTIPLY]: [
                    DST_COLOR,
                    ZERO,
                    ONE,
                    ONE_MINUS_SRC_ALPHA,
                ],
                [BlendMode.SCREEN]: [
                    ONE_MINUS_DST_COLOR,
                    ONE,
                    ONE,
                    ONE_MINUS_SRC_ALPHA,
                ],
                [BlendMode.OVERLAY]: [
                    DST_COLOR,
                    ONE_MINUS_SRC_ALPHA,
                    ONE,
                    ONE_MINUS_SRC_ALPHA,
                ],
            } satisfies Record<
                BlendMode,
                Parameters<WebGL2RenderingContext["blendFuncSeparate"]>
            >
        )[blend];
        gl.blendFuncSeparate(bf[0], bf[1], bf[2], bf[3]);
    }
    // Scratch meshes for the drawXXX methods, reused every call so drawing
    // a primitive allocates nothing (the options object aside).
    #scratchMesh = new Mesh<any>(this.defaultVertexFormat, [], []);
    #scratchPolygon = new PolygonMesh<any>(this.defaultVertexFormat, []);
    #scratchPts: Vec2[] = [];
    #scratchVec = new Vec2();

    /** Reset the scratch mesh and copy the draw options into its mod. */
    #beginScratch(opt: DrawOpt): Mesh<any> {
        const mesh = this.#scratchMesh;
        mesh.vertices.length = 0;
        mesh.indices.length = 0;
        const mod = mesh.mod;
        mod.tex = opt.tex;
        mod.color = opt.color;
        mod.opacity = opt.opacity;
        mod.shader = opt.shader;
        mod.uniforms = opt.uniforms;
        mod.blend = opt.blend;
        mod.fixed = opt.fixed;
        return mesh;
    }

    /** Append a vertex to the scratch mesh, reusing vertex objects. */
    #vertex(x: number, y: number, u?: number, v?: number): number {
        const vertices = this.#scratchMesh.vertices as DefaultVertex[];
        const i = vertices.length;
        const vertex = (vertices[i] ??= {});
        vertices.length = i + 1;
        vertex.x = x;
        vertex.y = y;
        vertex.u = u;
        vertex.v = v;
        vertex.r = vertex.g = vertex.b = vertex.a = undefined;
        return i;
    }

    /**
     * Apply pos/angle/scale/anchor from the options. The shape's local bounds
     * are (x0, y0) to (x0 + w, y0 + h); (defAx, defAy) is the anchor used when
     * the options don't give one. Returns whether a transform was pushed (and
     * so must be popped).
     */
    #pushOpt(
        opt: DrawOpt,
        x0: number,
        y0: number,
        w: number,
        h: number,
        defAx: number,
        defAy: number,
    ): boolean {
        const { pos, angle, scale, anchor } = opt;
        if (!pos && !angle && scale === undefined && !anchor) return false;
        this.pushTransform();
        const t = this.#transform;
        if (pos) Mat23_translateSelfV(t, pos);
        if (angle) Mat23_rotateSelf(t, angle);
        if (scale !== undefined) {
            if (typeof scale === "number")
                Vec2_set(this.#scratchVec, scale, scale);
            else Vec2_set(this.#scratchVec, scale.x, scale.y);
            Mat23_scaleSelfV(t, this.#scratchVec);
        }
        const ax = anchor ? anchor.x : defAx;
        const ay = anchor ? anchor.y : defAy;
        Vec2_set(
            this.#scratchVec,
            -(x0 + ((ax + 1) / 2) * w),
            -(y0 + ((ay + 1) / 2) * h),
        );
        Mat23_translateSelfV(t, this.#scratchVec);
        return true;
    }

    /** Prefill scratchPts with `count` Vec2's. */
    #pts(count: number): Vec2[] {
        const pts = this.#scratchPts;
        pts.length = count;
        for (let i = 0; i < count; i++) pts[i] ??= new Vec2();
        return pts;
    }

    drawRect(opt: DrawRectOpt) {
        const { width: w, height: h } = opt;
        const pushed = this.#pushOpt(opt, 0, 0, w, h, -1, -1);
        if (opt.fill !== false) {
            const mesh = this.#beginScratch(opt);
            this.#vertex(0, 0);
            this.#vertex(w, 0);
            this.#vertex(w, h);
            this.#vertex(0, h);
            mesh.indices.push(0, 1, 3, 1, 2, 3);
            this.drawMesh(mesh);
        }
        if (opt.outline || opt.fill === false) {
            const pts = this.#pts(4);
            Vec2_set(pts[0]!, 0, 0);
            Vec2_set(pts[1]!, w, 0);
            Vec2_set(pts[2]!, w, h);
            Vec2_set(pts[3]!, 0, h);
            this.#outline(opt, pts);
        }
        if (pushed) this.popTransform();
    }

    drawCircle(opt: DrawCircleOpt) {
        this.#ellipse(opt, opt.radius, opt.radius);
    }

    drawEllipse(opt: DrawEllipseOpt) {
        this.#ellipse(opt, opt.radiusX, opt.radiusY);
    }

    #ellipse(opt: DrawCircleOpt | DrawEllipseOpt, rx: number, ry: number) {
        const segments = opt.segments ?? clamp(ceil(max(rx, ry)), 12, 64);
        const pushed = this.#pushOpt(opt, -rx, -ry, rx * 2, ry * 2, 0, 0);
        if (opt.fill !== false) {
            const mesh = this.#beginScratch(opt);
            const center = this.#vertex(0, 0);
            for (let i = 0; i <= segments; i++) {
                const a = (i / segments) * Math.PI * 2;
                this.#vertex(Math.cos(a) * rx, Math.sin(a) * ry);
                if (i > 0)
                    mesh.indices.push(center, center + i, center + i + 1);
            }
            this.drawMesh(mesh);
        }
        if (opt.outline || opt.fill === false) {
            const pts = this.#pts(segments);
            for (let i = 0; i < segments; i++) {
                const a = (i / segments) * Math.PI * 2;
                Vec2_set(pts[i]!, Math.cos(a) * rx, Math.sin(a) * ry);
            }
            this.#outline(opt, pts);
        }
        if (pushed) this.popTransform();
    }

    drawTriangle(opt: DrawTriangleOpt) {
        const { p1, p2, p3 } = opt;
        const x0 = Math.min(p1.x, p2.x, p3.x),
            y0 = Math.min(p1.y, p2.y, p3.y);
        const pushed = this.#pushOpt(
            opt,
            x0,
            y0,
            Math.max(p1.x, p2.x, p3.x) - x0,
            Math.max(p1.y, p2.y, p3.y) - y0,
            -1,
            -1,
        );
        if (opt.fill !== false) {
            const mesh = this.#beginScratch(opt);
            this.#vertex(p1.x, p1.y);
            this.#vertex(p2.x, p2.y);
            this.#vertex(p3.x, p3.y);
            mesh.indices.push(0, 1, 2);
            this.drawMesh(mesh);
        }
        if (opt.outline || opt.fill === false) {
            const pts = this.#pts(3);
            Vec2_set(pts[0]!, p1.x, p1.y);
            Vec2_set(pts[1]!, p2.x, p2.y);
            Vec2_set(pts[2]!, p3.x, p3.y);
            this.#outline(opt, pts);
        }
        if (pushed) this.popTransform();
    }

    drawPolygon(opt: DrawPolygonOpt) {
        const pts = opt.pts;
        if (pts.length < 3) return;
        let x0 = Infinity,
            y0 = Infinity,
            x1 = -Infinity,
            y1 = -Infinity;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i]!;
            if (p.x < x0) x0 = p.x;
            if (p.y < y0) y0 = p.y;
            if (p.x > x1) x1 = p.x;
            if (p.y > y1) y1 = p.y;
        }
        const pushed = this.#pushOpt(opt, x0, y0, x1 - x0, y1 - y0, -1, -1);
        if (opt.fill !== false) {
            const mesh = this.#scratchPolygon;
            mesh.points = pts;
            const mod = mesh.mod;
            mod.tex = opt.tex;
            mod.color = opt.color;
            mod.opacity = opt.opacity;
            mod.shader = opt.shader;
            mod.uniforms = opt.uniforms;
            mod.blend = opt.blend;
            mod.fixed = opt.fixed;
            this.drawMesh(mesh);
        }
        if (opt.outline || opt.fill === false) this.#outline(opt, pts);
        if (pushed) this.popTransform();
    }

    /** Draw a closed outline around pts, in the current transform. */
    #outline(opt: DrawOpt & { outline?: OutlineOpt }, pts: Vec2[]) {
        const outline = opt.outline;
        this.#lines(
            pts,
            true,
            outline?.width ?? 1,
            outline?.color ?? opt.color,
            opt,
        );
    }

    drawLine(opt: DrawLineOpt) {
        const pts = this.#pts(2);
        Vec2_set(pts[0]!, opt.p1.x, opt.p1.y);
        Vec2_set(pts[1]!, opt.p2.x, opt.p2.y);
        const x0 = min(opt.p1.x, opt.p2.x),
            y0 = min(opt.p1.y, opt.p2.y);
        const pushed = this.#pushOpt(
            opt,
            x0,
            y0,
            abs(opt.p2.x - opt.p1.x),
            abs(opt.p2.y - opt.p1.y),
            -1,
            -1,
        );
        this.#lines(pts, false, opt.width ?? 1, opt.color, opt);
        if (pushed) this.popTransform();
    }

    drawLines(opt: DrawLinesOpt) {
        const pts = opt.pts;
        if (pts.length < 2) return;
        let x0 = Infinity,
            y0 = Infinity,
            x1 = -Infinity,
            y1 = -Infinity;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i]!;
            if (p.x < x0) x0 = p.x;
            if (p.y < y0) y0 = p.y;
            if (p.x > x1) x1 = p.x;
            if (p.y > y1) y1 = p.y;
        }
        const pushed = this.#pushOpt(opt, x0, y0, x1 - x0, y1 - y0, -1, -1);
        this.#lines(pts, opt.closed ?? false, opt.width ?? 1, opt.color, opt);
        if (pushed) this.popTransform();
    }

    /**
     * A polyline as segment quads with disc joints, in the current transform
     * (pos/angle/scale/anchor of `opt` are the caller's job, except through
     * drawLines where pts are already in draw space).
     */
    #lines(
        pts: Vec2[],
        closed: boolean,
        width: number,
        color: Color | undefined,
        opt: DrawOpt,
    ) {
        const mesh = this.#beginScratch(opt);
        mesh.mod.color = color;
        const half = width / 2;
        const count = closed ? pts.length : pts.length - 1;
        for (let i = 0; i < count; i++) {
            const a = pts[i]!,
                b = pts[(i + 1) % pts.length]!;
            const dx = b.x - a.x,
                dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = (-dy / len) * half,
                ny = (dx / len) * half;
            const base = mesh.vertices.length;
            this.#vertex(a.x + nx, a.y + ny);
            this.#vertex(b.x + nx, b.y + ny);
            this.#vertex(b.x - nx, b.y - ny);
            this.#vertex(a.x - nx, a.y - ny);
            mesh.indices.push(
                base,
                base + 1,
                base + 3,
                base + 1,
                base + 2,
                base + 3,
            );
            // Disc joint at b (except past the end of an open line).
            if (closed || i < count - 1) {
                const center = this.#vertex(b.x, b.y);
                const segments = 8;
                for (let j = 0; j <= segments; j++) {
                    const angle = (j / segments) * Math.PI * 2;
                    this.#vertex(
                        b.x + Math.cos(angle) * half,
                        b.y + Math.sin(angle) * half,
                    );
                    if (j > 0)
                        mesh.indices.push(center, center + j, center + j + 1);
                }
            }
        }
        this.drawMesh(mesh);
    }

    drawSprite(opt: DrawSpriteOpt) {
        const sprite = this.sprites.get(opt.sprite);
        if (!sprite) return;
        const w = opt.width ?? spriteWidth(sprite);
        const h = opt.height ?? spriteHeight(sprite);
        const pushed = this.#pushOpt(opt, 0, 0, w, h, -1, -1);
        const mesh = this.#beginScratch(opt);
        mesh.mod.tex = opt.sprite;
        const u0 = opt.flipX ? 1 : 0,
            u1 = opt.flipX ? 0 : 1,
            v0 = opt.flipY ? 1 : 0,
            v1 = opt.flipY ? 0 : 1;
        this.#vertex(0, 0, u0, v0);
        this.#vertex(w, 0, u1, v0);
        this.#vertex(w, h, u1, v1);
        this.#vertex(0, h, u0, v1);
        mesh.indices.push(0, 1, 3, 1, 2, 3);
        this.drawMesh(mesh);
        if (pushed) this.popTransform();
    }

    drawUVQuad(opt: DrawUVQuadOpt) {
        const { width: w, height: h, quad } = opt;
        const pushed = this.#pushOpt(opt, 0, 0, w, h, -1, -1);
        const mesh = this.#beginScratch(opt);
        mesh.mod.tex = opt.sprite;
        this.#vertex(0, 0, quad.x, quad.y);
        this.#vertex(w, 0, quad.x + quad.w, quad.y);
        this.#vertex(w, h, quad.x + quad.w, quad.y + quad.h);
        this.#vertex(0, h, quad.x, quad.y + quad.h);
        mesh.indices.push(0, 1, 3, 1, 2, 3);
        this.drawMesh(mesh);
        if (pushed) this.popTransform();
    }

    destroy() {
        this.#cleanups.forEach((cleanup) => cleanup());
        this.gl.getExtension("WEBGL_lose_context")?.loseContext();
        this.#resizeObserver.disconnect();
        // Cause an error if it tries to be used again
        (this as any).gl = null;
        this.#cleanups.length = 0;
    }
    /** @private */
    addCleanup(cleanup: () => void) {
        this.#cleanups.push(cleanup);
    }
    #textureNumberMap = new Map<Texture, number>();
    #textureNumberCounter = 1;
    /** @private */
    textureNumber(texName: string): [number, Vec2 | null, Vec2 | null] {
        const texInfo = this.#spriteFor(texName);
        if (!texInfo) return [-1, null, null];
        const tex = texInfo.tex,
            quad = texInfo.quad;
        let n = this.#textureNumberMap.get(tex);

        if (n === undefined) {
            // Assign new unit
            n = this.#textureNumberCounter++;

            // Check if this unit is actually available
            const gl = this.gl;
            const { TEXTURE0, TEXTURE_2D, MAX_COMBINED_TEXTURE_IMAGE_UNITS } =
                gl;
            if (gl.getParameter(MAX_COMBINED_TEXTURE_IMAGE_UNITS) < n) {
                throw new Error("too many textures as uniforms");
            }

            // Assign texture to unit
            gl.activeTexture(TEXTURE0 + n);
            gl.bindTexture(TEXTURE_2D, tex.glTex);
            gl.activeTexture(TEXTURE0);

            // Remember location
            this.#textureNumberMap.set(tex, n);
        }

        return [n, new Vec2(quad.x, quad.y), new Vec2(quad.w, quad.h)];
    }
    drawStenciled(stencil: Stencil, mask: () => void, content: () => void) {
        this.#flush();

        const gl = this.gl;
        const {
            STENCIL_BUFFER_BIT,
            STENCIL_TEST,
            NEVER,
            NOTEQUAL,
            EQUAL,
            REPLACE,
            KEEP,
        } = gl;

        gl.clear(STENCIL_BUFFER_BIT);
        gl.enable(STENCIL_TEST);

        // don't perform test, pure write
        gl.stencilFunc(NEVER, 1, 255);

        // always replace since we're writing to the buffer
        gl.stencilOp(REPLACE, REPLACE, REPLACE);

        mask();
        this.#flush();

        // perform test
        gl.stencilFunc(
            stencil === Stencil.SUBTRACT
                ? NOTEQUAL
                : stencil === Stencil.INTERSECT
                  ? EQUAL
                  : NEVER,
            1,
            255,
        );

        // don't write since we're only testing
        gl.stencilOp(KEEP, KEEP, KEEP);

        content();
        this.#flush();
        gl.disable(STENCIL_TEST);
    }

    pushTransform() {
        Mat23_copyFrom(
            (this.#transformStack[++this.#transformStackIndex] ??= new Mat23()),
            this.#transform,
        );
    }
    popTransform() {
        if (this.#transformStackIndex >= 0) {
            Mat23_copyFrom(
                this.#transform,
                this.#transformStack[this.#transformStackIndex--]!,
            );
        }
    }
    pushMatrix(m: Mat23) {
        this.pushTransform();
        Mat23_copyFrom(this.#transform, m);
    }
    canvasToScreen(cssPt: Vec2) {
        const { drawingBufferHeight, drawingBufferWidth } = this.gl;
        const viewportWidth = drawingBufferWidth / this.#pixelDensity;
        const viewportHeight = drawingBufferHeight / this.#pixelDensity;
        return new Vec2(
            (cssPt.x * this.#canvasScaleX * this.#width) / viewportWidth,
            (cssPt.y * this.#canvasScaleY * this.#height) / viewportHeight,
        );
    }
    get width() {
        return this.#width;
    }
    get height() {
        return this.#height;
    }
}
