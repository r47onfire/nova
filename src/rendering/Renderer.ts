import {
    Circle,
    Color,
    COLOR_BLACK,
    CompoundShape,
    Ellipse,
    Line,
    M23_IDENTITY,
    M4_IDENTITY,
    Mat23,
    Mat23_copyFrom,
    Mat23_mul_Mat23_i,
    Mat23_rotateSelf,
    Mat23_scaleSelfV,
    Mat23_translateSelfV,
    Mat4,
    Point,
    Points_bbox,
    Polygon,
    Quad,
    Quad_UNIT,
    Rect,
    Shape,
    Shape_bbox,
    ShapeType,
    Vec2,
    Vec2_copy,
    Vec2_isZero,
    Vec2_set,
} from "@r47onfire/game-math";
import { from, last } from "lib0/array";
import { isNumber } from "lib0/function";
import { min } from "lib0/math";
import Nova from "..";
import { Registry } from "../registry";
import { deepEqual } from "../utils";
import { DefaultVertex, makeDefaultVertexFormat } from "./defaultVertexFormat";
import { FrameBuffer } from "./FrameBuffer";
import {
    CircleMesh,
    EllipseMesh,
    FanShapeMesh,
    LineMesh,
    OutlineOpt,
    PointMesh,
    PolygonMesh,
    PolylineMesh,
    RectMesh,
    ShapeMesh,
} from "./meshes";
import { Mesh } from "./meshes/Mesh";
import { RenderModifiers } from "./RenderModifiers";
import {
    BlendMode,
    createShaderFromDefaultTemplate,
    Shader,
    UniformEntry,
    UniformType,
} from "./Shader";
import { DrawTextOpt, FontFormat, vectorFontFormat } from "./FontFormat";
import { SpriteID } from "./Sprite";
import { Font } from "./FontFormat";
import { Stencil } from "./stencil";
import { TexPacker, TexRegion } from "./TexPacker";
import { TexFilter, Texture, TexWrapMode } from "./Texture";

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
    /** Texture atlas size for the sprite packer. Default 2048. */
    texPackerSize?: number;
    /** Padding between packed sprites, in pixels. Default 2. */
    texPackerPadding?: number;
}

/** Options for packing a sprite image into the atlas. */
export interface PackSpriteOpt {
    /** Texture filter. Default the renderer's default filter. */
    filter?: TexFilter;
    /**
     * Slice the image into a grid of frames, registered as `<id>/0`, `<id>/1`,
     * ... in row-major order. The sprite id itself gets the first frame.
     */
    sliceX?: number;
    sliceY?: number;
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
    /** Position offset the shape is drawn at. Default is no offset. */
    pos?: Vec2;
    /** Scale factor, uniform or per-axis. */
    scale?: number | Vec2;
    /** Rotation in degrees, around `pos`. */
    angle?: number;
    /**
     * Which point of the shape's bounding box `pos` refers to, -1..1 per axis
     * (-1,-1 is topleft, 0,0 is center). Without an anchor, `pos` is a plain
     * offset and the shape keeps its own coordinates.
     */
    anchor?: Vec2;
}

/** Options for {@link Renderer.drawShape} and the shape drawXXX methods. */
export interface DrawShapeOpt extends DrawOpt {
    /** Default true; false draws only the outline. */
    fill?: boolean;
    outline?: OutlineOpt;
    /** Perimeter segments for circle/ellipse/point. Default from radius. */
    segments?: number;
    /** Line width, for line shapes. */
    width?: number;
    /** Disc radius, for point shapes. */
    radius?: number;
}

export interface DrawRectOpt extends DrawShapeOpt {
    width: number;
    height: number;
}

export interface DrawCircleOpt extends DrawShapeOpt {
    radius: number;
}

export interface DrawEllipseOpt extends DrawShapeOpt {
    radiusX: number;
    radiusY: number;
}

export interface DrawTriangleOpt extends DrawShapeOpt {
    p1: Vec2;
    p2: Vec2;
    p3: Vec2;
}

export interface DrawPolygonOpt extends DrawShapeOpt {
    pts: Vec2[];
}

export interface DrawLineOpt extends DrawShapeOpt {
    p1: Vec2;
    p2: Vec2;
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
    /**
     * Sprite whose texture is sampled. Optional: without one the quad is plain
     * 0..1 UV space, for fragment-shader-generated content.
     */
    sprite?: SpriteID;
    /** Sub-rectangle to sample, in 0..1 sprite space. Default full. */
    quad?: Quad;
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
    #internalTextures: Partial<Record<InternalTexture, TexRegion>> = {};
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
    #sprites: Registry<TexRegion>;
    #packer: TexPacker;
    /** Fonts, keyed `${gameId}:font`. */
    readonly fonts: Registry<Font>;
    /**
     * Font formats by font kind. Not a registry: formats are provided solely by
     * plugins (plus the built-in vector format), never by mods at runtime.
     */
    readonly fontFormats = new Map<string, FontFormat<any>>();
    readonly defaultVertexFormat = makeDefaultVertexFormat(
        () => this.#transform,
    );
    constructor(game: Nova, options: RendererOptions) {
        this.#game = game;
        this.#sprites = game.rr.createBuiltin<TexRegion>("sprite", {
            synced: true,
        });
        this.fonts = game.rr.createBuiltin<Font>("font", { synced: true });
        this.registerFontFormat(vectorFontFormat);
        const packerSize = options.texPackerSize ?? 2048;
        this.#packer = new TexPacker(
            this,
            packerSize,
            packerSize,
            options.texPackerPadding ?? 2,
        );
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
            antialias: false,
            depth: true,
            stencil: true,
            alpha: false,
            preserveDrawingBuffer: false,
        });
        if (!gl) {
            throw new Error("WebGL 2 not supported (what?!)");
        }
        this.gl = gl;
        const { TEXTURE_2D, FRAMEBUFFER, RENDERBUFFER, DITHER, BLEND } = gl;
        gl.enable(DITHER);
        gl.enable(BLEND);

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
        this.#internalTextures[InternalTexture.SCREEN] = new TexRegion(
            fbTex,
            new Quad(0, 0, 1, 1),
            -1,
        );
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
    #inFrame = false;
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
        const { COLOR_BUFFER_BIT } = gl;
        const { r, g, b } = this.backgroundColor;
        gl.clearColor(r, g, b, 1);
        // clear screen
        gl.clear(COLOR_BUFFER_BIT);
        // clear framebuffer
        this.#frameBuffer.bind();
        gl.clear(COLOR_BUFFER_BIT);
        this.#drawCalls = 0;
        // Clear active transform
        this.#transformStackIndex = 0;
        // Use setter so it copies into a mutable matrix
        this.transform = M23_IDENTITY;
        if (this.#didResize) {
            this.#didResize = false;
            this.#game.emitScreen("resize");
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
        this.#packer.sync();
        this.#startFrame();
        this.#inFrame = true;
        try {
            frameCb();
        } finally {
            // #endFrame's blit is itself a drawMesh, so stay in-frame
            // until it has flushed.
            try {
                this.#endFrame();
            } finally {
                this.#inFrame = false;
            }
        }
    }
    /** Resolve a texture name: internal textures first, then sprites. */
    #spriteFor(
        tex: string | InternalTexture | undefined,
    ): TexRegion | undefined {
        if (tex === undefined) return undefined;
        return (
            this.#internalTextures[tex as InternalTexture] ??
            this.#sprites.get(tex as SpriteID)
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
    /**
     * Pixel size of a sprite by id, written into `out` (no allocation, this
     * runs per sprite mesh per draw). Returns false if unregistered.
     */
    spriteSize(id: SpriteID, out: { w: number; h: number }): boolean {
        const region = this.#sprites.get(id);
        if (!region) return false;
        out.w = region.w;
        out.h = region.h;
        return true;
    }

    drawMesh(mesh: Mesh<any>) {
        if (!this.#inFrame) console.warn("draw call outside of doFrame() ?!?");
        mesh.update(this);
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
    // Temp shapes/meshes for the drawXXX methods, reused every call so
    // drawing a primitive allocates nothing (the options object aside).
    #tempRect = new Rect(new Vec2(), new Vec2());
    #tempCircle = new Circle(new Vec2(), 0);
    #tempEllipse = new Ellipse(new Vec2(), 0, 0);
    #tempPolygon = new Polygon([new Vec2(), new Vec2(), new Vec2()]);
    #tempLine = new Line(new Vec2(), new Vec2());
    #partOptScratch: DrawShapeOpt = {};
    #tempShapeMeshes: Record<
        Exclude<ShapeType, ShapeType.COMPOUND>,
        ShapeMesh<any, any>
    > = {
        [ShapeType.CIRCLE]: new CircleMesh(
            this.defaultVertexFormat,
            this.#tempCircle,
        ),
        [ShapeType.ELLIPSE]: new EllipseMesh(
            this.defaultVertexFormat,
            this.#tempEllipse,
        ),
        [ShapeType.LINE]: new LineMesh(
            this.defaultVertexFormat,
            this.#tempLine,
        ),
        [ShapeType.POINT]: new PointMesh(
            this.defaultVertexFormat,
            new Point(new Vec2()),
        ),
        [ShapeType.POLYGON]: new PolygonMesh(
            this.defaultVertexFormat,
            this.#tempPolygon,
        ),
        [ShapeType.RECTANGLE]: new RectMesh(
            this.defaultVertexFormat,
            this.#tempRect,
        ),
    };
    #tempPolyline = new PolylineMesh<any>(this.defaultVertexFormat);
    #scratchMesh = new Mesh<any>(this.defaultVertexFormat, [], []);
    #bboxRect = new Rect(new Vec2(), new Vec2());
    #scratchVec = new Vec2();

    /** Copy the render-modifier fields of the options into a mesh's mod. */
    #applyMod(mesh: Mesh<any>, opt: DrawOpt) {
        const mod = mesh.mod;
        mod.tex = opt.tex;
        // Shape/polyline meshes carry color per-vertex; the scratch mesh
        // (sprite/uv quad) has no vertex colors, so it goes through mod.
        mod.color = mesh instanceof PolylineMesh ? undefined : opt.color;
        mod.opacity = opt.opacity;
        mod.shader = opt.shader;
        mod.uniforms = opt.uniforms;
        mod.blend = opt.blend;
        mod.fixed = opt.fixed;
    }

    /**
     * Apply pos/angle/scale/anchor from the options. Anchor shifts by the
     * shape's bounding box; without an anchor, pos is a plain offset. Returns
     * whether a transform was pushed (and so must be popped).
     */
    #pushOpt(opt: DrawOpt, bbox?: Rect): boolean {
        const { pos, angle, scale, anchor } = opt;
        if (
            (!pos || Vec2_isZero(pos)) &&
            !angle &&
            (!scale || (typeof scale !== "number" && Vec2_isZero(scale))) &&
            !anchor
        )
            return false;
        this.pushTransform();
        const t = this.#transform;
        if (pos) Mat23_translateSelfV(t, pos);
        if (angle) Mat23_rotateSelf(t, angle);
        if (scale !== undefined) {
            if (typeof scale === "number")
                Vec2_set(this.#scratchVec, scale, scale);
            else Vec2_copy(scale, this.#scratchVec);
            Mat23_scaleSelfV(t, this.#scratchVec);
        }
        if (anchor && bbox) {
            Vec2_set(
                this.#scratchVec,
                -(bbox.pos.x + ((anchor.x + 1) / 2) * bbox.width),
                -(bbox.pos.y + ((anchor.y + 1) / 2) * bbox.height),
            );
            Mat23_translateSelfV(t, this.#scratchVec);
        }
        return true;
    }

    /**
     * Draw a game-math shape, dispatching on its type tag to the matching temp
     * ShapeMesh. The shape is drawn using its own position; `pos` in the
     * options adds to that it.
     */
    drawShape(shape: Shape, opt: DrawShapeOpt = {}) {
        if (shape.type === ShapeType.COMPOUND) {
            // No CompoundMesh: draw each part under the compound transform.
            // The opt transform/anchor applies once, to the whole compound.
            const compound = shape as CompoundShape;
            const pushed = this.#pushOpt(
                opt,
                opt.anchor && Shape_bbox(shape, this.#bboxRect),
            );
            this.pushTransform();
            Mat23_mul_Mat23_i(this.#transform, compound.transform);
            const partOpt = Object.assign(this.#partOptScratch, opt, {
                pos: undefined,
                angle: 0,
                scale: undefined,
                anchor: undefined,
            });
            for (let i = 0; i < compound.parts.length; i++)
                this.drawShape(compound.parts[i]!, partOpt);
            this.popTransform();
            if (pushed) this.popTransform();
            return;
        }
        const mesh = this.#tempShapeMeshes[shape.type];
        mesh.shape = shape;
        mesh.color = opt.color;
        mesh.fill = opt.fill ?? true;
        mesh.outline = opt.outline;
        if (mesh instanceof FanShapeMesh) mesh.segments = opt.segments ?? 0;
        if (mesh instanceof LineMesh) mesh.width = opt.width ?? 1;
        if (mesh instanceof PointMesh) mesh.radius = opt.radius ?? 2;
        this.#applyMod(mesh, opt);
        const pushed = this.#pushOpt(
            opt,
            opt.anchor && Shape_bbox(shape, this.#bboxRect),
        );
        this.drawMesh(mesh);
        if (pushed) this.popTransform();
    }

    drawRect(opt: DrawRectOpt) {
        const rect = this.#tempRect;
        rect.pos.x = rect.pos.y = 0;
        rect.width = opt.width;
        rect.height = opt.height;
        this.drawShape(rect, opt);
    }

    drawCircle(opt: DrawCircleOpt) {
        const circle = this.#tempCircle;
        circle.center.x = circle.center.y = 0;
        circle.radius = opt.radius;
        this.drawShape(circle, opt);
    }

    drawEllipse(opt: DrawEllipseOpt) {
        const ellipse = this.#tempEllipse;
        ellipse.center.x = ellipse.center.y = 0;
        ellipse.radiusX = opt.radiusX;
        ellipse.radiusY = opt.radiusY;
        ellipse.angle = 0;
        this.drawShape(ellipse, opt);
    }

    drawTriangle(opt: DrawTriangleOpt) {
        const polygon = this.#tempPolygon;
        polygon.pts.length = 3;
        polygon.pts[0] = opt.p1;
        polygon.pts[1] = opt.p2;
        polygon.pts[2] = opt.p3;
        this.drawShape(polygon, opt);
    }

    drawPolygon(opt: DrawPolygonOpt) {
        if (opt.pts.length < 3) return;
        this.#tempPolygon.pts = opt.pts as Polygon["pts"];
        this.drawShape(this.#tempPolygon, opt);
    }

    drawLine(opt: DrawLineOpt) {
        const line = this.#tempLine;
        line.p1 = opt.p1;
        line.p2 = opt.p2;
        this.drawShape(line, opt);
    }

    drawLines(opt: DrawLinesOpt) {
        if (opt.pts.length === 0) return;
        const mesh = this.#tempPolyline;
        mesh.pts = opt.pts;
        mesh.closed = opt.closed ?? false;
        mesh.width = opt.width ?? 1;
        mesh.color = opt.color;
        this.#applyMod(mesh, opt);
        if (opt.anchor) {
            Points_bbox(opt.pts, this.#bboxRect);
        }
        const pushed = this.#pushOpt(opt, this.#bboxRect);
        this.drawMesh(mesh);
        if (pushed) this.popTransform();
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
     * Pack an image into the texture atlas and register it under `id`
     * (replacing any previous sprite with that id). With sliceX/sliceY, frames
     * register as `<id>/0`, `<id>/1`, ... and `id` gets frame 0. Returns the
     * registered region for `id`.
     */
    packSprite(
        id: SpriteID,
        img: ImageBitmap | HTMLCanvasElement | HTMLImageElement,
        opt: PackSpriteOpt = {},
    ): TexRegion {
        const filter = opt.filter ?? this.defTexFilter;
        const sliceX = opt.sliceX ?? 1;
        const sliceY = opt.sliceY ?? 1;
        let region: TexRegion;
        if (sliceX === 1 && sliceY === 1) {
            region = this.#packer.add(img, filter);
        } else {
            const frames: Quad[] = [];
            for (let y = 0; y < sliceY; y++)
                for (let x = 0; x < sliceX; x++)
                    frames.push(
                        new Quad(
                            x / sliceX,
                            y / sliceY,
                            1 / sliceX,
                            1 / sliceY,
                        ),
                    );
            const regions = this.#packer.addPrepacked(img, filter, frames);
            for (let i = 0; i < regions.length; i++) {
                const frameId = `${id}/${i}` as SpriteID;
                this.#sprites.remove(frameId);
                this.#sprites.register(frameId, regions[i]!);
            }
            region = regions[0]!;
        }
        this.#sprites.remove(id);
        this.#sprites.register(id, region);
        return region;
    }

    /**
     * Pack an image with arbitrary frame quads (Aseprite-style): frames
     * register as `<id>/0`, `<id>/1`, ..., `id` gets frame 0.
     */
    packFrames(
        id: SpriteID,
        img: ImageBitmap | HTMLCanvasElement | HTMLImageElement,
        frames: Quad[],
        filter: TexFilter = this.defTexFilter,
    ): TexRegion {
        const regions = this.#packer.addPrepacked(img, filter, frames);
        for (let i = 0; i < regions.length; i++) {
            const frameId = `${id}/${i}` as SpriteID;
            this.#sprites.remove(frameId);
            this.#sprites.register(frameId, regions[i]!);
        }
        const region = regions[0]!;
        this.#sprites.remove(id);
        this.#sprites.register(id, region);
        return region;
    }

    /** Provide a font format. Called by plugins at initialization. */
    registerFontFormat(format: FontFormat<any>): void {
        this.fontFormats.set(format.kind, format);
    }

    fontFormatFor<F extends Font>(font: F): FontFormat<F> {
        const format = this.fontFormats.get(font.kind);
        if (!format)
            throw new Error(
                `no font format for kind "${font.kind}" (is the plugin that provides it loaded?)`,
            );
        return format;
    }

    /**
     * Draw text through a font format, one character at a time (Kaplay's
     * debug-log style), so per-character styling can hook in later. Defaults to
     * the built-in vector font. Newlines advance a line.
     */
    drawText(opt: DrawTextOpt & { font?: Font }): void {
        const font = opt.font ?? { kind: "vector" as const };
        const format = this.fontFormatFor(font);
        const size = opt.size ?? 12;
        const pos = opt.pos ?? new Vec2();
        let cx = pos.x;
        let cy = pos.y;
        for (const ch of opt.text) {
            if (ch === "\n") {
                cx = pos.x;
                cy += size * 1.5;
                continue;
            }
            cx += format.draw(this, font, ch, {
                ...opt,
                text: ch,
                pos: new Vec2(cx, cy),
            });
        }
    }

    drawSprite(opt: DrawSpriteOpt) {
        const sprite = this.#sprites.get(opt.sprite);
        if (!sprite) return;
        const w = opt.width ?? sprite.w;
        const h = opt.height ?? sprite.h;
        const bbox = this.#bboxRect;
        bbox.pos.x = bbox.pos.y = 0;
        bbox.width = w;
        bbox.height = h;
        const pushed = this.#pushOpt(opt, bbox);
        const mesh = this.#scratchMesh;
        mesh.vertices.length = 0;
        mesh.indices.length = 0;
        this.#applyMod(mesh, opt);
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
        const { width: w, height: h } = opt;
        const quad = opt.quad ?? Quad_UNIT;
        const bbox = this.#bboxRect;
        bbox.pos.x = bbox.pos.y = 0;
        bbox.width = w;
        bbox.height = h;
        const pushed = this.#pushOpt(opt, bbox);
        const mesh = this.#scratchMesh;
        mesh.vertices.length = 0;
        mesh.indices.length = 0;
        this.#applyMod(mesh, opt);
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
