import {
  canvasCommand,
  type CanvasCommand,
  type CanvasRecording,
  type CanvasState,
  type CanvasOperation,
  type FontResource,
  type GradientPaint,
  type PaintValue,
} from "./protocol";
import { TextRunRecorder } from "./text";

const recordings = new WeakMap<HTMLCanvasElement, CanvasRecording>();
const binaryImages = new WeakMap<HTMLCanvasElement, Promise<Blob>[]>();
const releases = new WeakMap<HTMLCanvasElement, () => void>();
const gradients = new WeakMap<CanvasGradient, GradientPaint>();
const createElement = (tag: "canvas") => document.createElement(tag);
const draw = [
  "save",
  "restore",
  "beginPath",
  "closePath",
  "moveTo",
  "lineTo",
  "bezierCurveTo",
  "quadraticCurveTo",
  "rect",
  "roundRect",
  "arc",
  "arcTo",
  "ellipse",
  "clip",
  "fill",
  "stroke",
  "fillRect",
  "strokeRect",
  "clearRect",
  "fillText",
  "strokeText",
  "drawImage",
] as const satisfies readonly CanvasOperation[];

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  return ctx;
}

function imageDimensions(source: unknown): { width: number; height: number } | null {
  if (source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
    };
  }
  if (
    source instanceof HTMLCanvasElement ||
    source instanceof HTMLVideoElement ||
    (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) ||
    (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas)
  ) {
    return { width: source.width, height: source.height };
  }
  return null;
}

function parseLetterSpacingPx(ctx: CanvasRenderingContext2D): number | undefined {
  const raw = (ctx as unknown as { letterSpacing?: string }).letterSpacing;
  if (!raw || raw === "0px" || raw === "normal") return undefined;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))px$/i.exec(raw.trim());
  if (!match) return undefined;
  const px = Number(match[1]);
  return Number.isFinite(px) && px !== 0 ? px : undefined;
}

function serializePaint(paint: string | CanvasGradient | CanvasPattern): PaintValue {
  if (typeof paint === "string") return paint;
  const recorded = gradients.get(paint as CanvasGradient);
  if (recorded) {
    return { ...recorded, stops: recorded.stops.map((stop) => ({ ...stop })) };
  }
  return {};
}

function normalizeCornerRadius(radius: unknown): [number, number] {
  if (typeof radius === "number") return [radius, radius];
  if (typeof radius === "object" && radius !== null) {
    const point = radius as { x?: number; y?: number };
    const x = typeof point.x === "number" ? point.x : 0;
    const y = typeof point.y === "number" ? point.y : x;
    return [x, y];
  }
  return [0, 0];
}

function normalizeRoundRectArgs(args: unknown[]): number[] {
  const [x, y, w, h, rawRadii] = args;
  const list = Array.isArray(rawRadii) ? rawRadii : rawRadii === undefined ? [0] : [rawRadii];
  const r = list.map(normalizeCornerRadius);
  let c0: [number, number], c1: [number, number], c2: [number, number], c3: [number, number];
  if (r.length === 1) {
    c0 = c1 = c2 = c3 = r[0];
  } else if (r.length === 2) {
    c0 = c2 = r[0];
    c1 = c3 = r[1];
  } else if (r.length === 3) {
    c0 = r[0];
    c1 = c3 = r[1];
    c2 = r[2];
  } else if (r.length >= 4) {
    c0 = r[0];
    c1 = r[1];
    c2 = r[2];
    c3 = r[3];
  } else {
    c0 = c1 = c2 = c3 = [0, 0];
  }
  return [
    x as number,
    y as number,
    w as number,
    h as number,
    c0[0],
    c0[1],
    c1[0],
    c1[1],
    c2[0],
    c2[1],
    c3[0],
    c3[1],
  ];
}

function snapshotCanvasToBlob(image: HTMLCanvasElement): Promise<Blob> {
  const blob = new Promise<Blob>((resolve, reject) =>
    image.toBlob((value) => {
      image.width = image.height = 0;
      if (value) resolve(value);
      else reject(new Error("Canvas PNG unavailable"));
    }, "image/png"),
  );
  // 编码失败由 encodePage 上报；异步绘图期间不产生未处理 rejection。
  void blob.catch(() => {});
  return blob;
}

/** 必须在绘图前调用；图片快照保留为 Blob，由 encodePage 二进制传输。 */
export function recordCanvas(canvas: HTMLCanvasElement): CanvasRecording {
  const existing = recordings.get(canvas);
  if (existing) return existing;
  const ctx = context(canvas);
  const recording: CanvasRecording = { commands: [], unsupported: [] };
  const images: Promise<Blob>[] = [];
  const textRuns = new TextRunRecorder();
  const originals = new Map<string, PropertyDescriptor | undefined>();
  // 缓存画布默认排版方向，避免每次绘图调用触发 getComputedStyle 回流。
  const inheritedDirection: "ltr" | "rtl" =
    typeof getComputedStyle === "function" && getComputedStyle(canvas).direction === "rtl"
      ? "rtl"
      : "ltr";
  binaryImages.set(canvas, images);

  const trackGradient = (gradient: CanvasGradient, spec: GradientPaint): CanvasGradient => {
    gradients.set(gradient, spec);
    const originalStop = gradient.addColorStop.bind(gradient);
    Object.defineProperty(gradient, "addColorStop", {
      configurable: true,
      writable: true,
      value: (offset: number, color: string) => {
        originalStop(offset, color);
        spec.stops.push({ offset, color });
      },
    });
    return gradient;
  };

  for (const method of ["createLinearGradient", "createRadialGradient"] as const) {
    const original = ctx[method];
    originals.set(method, Object.getOwnPropertyDescriptor(ctx, method));
    Object.defineProperty(ctx, method, {
      configurable: true,
      writable: true,
      enumerable: true,
      value: (...args: number[]): CanvasGradient => {
        const gradient = Reflect.apply(original, ctx, args) as CanvasGradient;
        if (method === "createLinearGradient") {
          return trackGradient(gradient, {
            kind: "linear",
            x0: args[0],
            y0: args[1],
            x1: args[2],
            y1: args[3],
            stops: [],
          });
        }
        return trackGradient(gradient, {
          kind: "radial",
          x0: args[0],
          y0: args[1],
          r0: args[2],
          x1: args[3],
          y1: args[4],
          r1: args[5],
          stops: [],
        });
      },
    });
  }

  const state = (): CanvasState => {
    const { a, b, c, d, e, f } = ctx.getTransform();
    const letterSpacing = parseLetterSpacingPx(ctx);
    return {
      matrix: [a, b, c, d, e, f],
      fill: serializePaint(ctx.fillStyle),
      stroke: serializePaint(ctx.strokeStyle),
      alpha: ctx.globalAlpha,
      lineWidth: ctx.lineWidth,
      lineCap: ctx.lineCap,
      lineJoin: ctx.lineJoin,
      miterLimit: ctx.miterLimit,
      dash: ctx.getLineDash(),
      dashOffset: ctx.lineDashOffset,
      font: ctx.font,
      baseline: ctx.textBaseline,
      align: ctx.textAlign,
      direction: ctx.direction === "inherit" ? inheritedDirection : ctx.direction,
      ...(letterSpacing !== undefined ? { letterSpacing } : {}),
      composite: ctx.globalCompositeOperation,
      shadowBlur: ctx.shadowBlur,
      shadowOffsetX: ctx.shadowOffsetX,
      shadowOffsetY: ctx.shadowOffsetY,
      shadowColor: ctx.shadowColor,
    };
  };

  // 将 putImageData 转为设备坐标下的 drawImage 快照，避免像素效果静默丢失。
  const originalPutImageData = Reflect.get(ctx, "putImageData") as (...args: unknown[]) => void;
  originals.set("putImageData", Object.getOwnPropertyDescriptor(ctx, "putImageData"));
  Object.defineProperty(ctx, "putImageData", {
    configurable: true,
    writable: true,
    enumerable: true,
    value: (...args: unknown[]): void => {
      const [imageData, dx, dy, dirtyX, dirtyY, dirtyWidth, dirtyHeight] = args as [
        ImageData,
        number,
        number,
        number?,
        number?,
        number?,
        number?,
      ];
      if (imageData && typeof dx === "number" && typeof dy === "number") {
        const sx = dirtyX ?? 0;
        const sy = dirtyY ?? 0;
        const sw = dirtyWidth ?? imageData.width - sx;
        const sh = dirtyHeight ?? imageData.height - sy;
        if (sw > 0 && sh > 0) {
          const temp = createElement("canvas");
          temp.width = imageData.width;
          temp.height = imageData.height;
          context(temp).putImageData(imageData, 0, 0);
          const payload = `@binary:${images.length}`;
          images.push(snapshotCanvasToBlob(temp));
          const saved = {
            ...state(),
            matrix: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number],
            alpha: 1,
          };
          const wireArgs =
            dirtyX !== undefined
              ? [
                  { png: payload, width: imageData.width, height: imageData.height },
                  sx,
                  sy,
                  sw,
                  sh,
                  dx + sx,
                  dy + sy,
                  sw,
                  sh,
                ]
              : [
                  { png: payload, width: imageData.width, height: imageData.height },
                  dx,
                  dy,
                  imageData.width,
                  imageData.height,
                ];
          textRuns.append(recording.commands, canvasCommand("drawImage", wireArgs, saved));
        }
      }
      Reflect.apply(originalPutImageData, ctx, args);
    },
  });

  for (const name of draw) {
    const original = ctx[name];
    if (typeof original !== "function") continue;
    originals.set(name, Object.getOwnPropertyDescriptor(ctx, name));
    // DOM 重载函数的动态拦截采用 unknown[]，校验后才进入序列化协议。
    Object.defineProperty(ctx, name, {
      configurable: true,
      writable: true,
      enumerable: true,
      value: (...args: unknown[]): void => {
        const saved = state();
        let serial = args;
        if (name === "roundRect") {
          serial = normalizeRoundRectArgs(args);
        } else if (name === "drawImage") {
          const source = args[0];
          const dims = imageDimensions(source);
          if (!dims || dims.width <= 0 || dims.height <= 0)
            throw new Error("Unsupported Canvas image source");
          const image = createElement("canvas");
          image.width = dims.width;
          image.height = dims.height;
          context(image).drawImage(source as CanvasImageSource, 0, 0);
          const payload = `@binary:${images.length}`;
          images.push(snapshotCanvasToBlob(image));
          serial = [{ png: payload, width: dims.width, height: dims.height }, ...args.slice(1)];
          if (args.length === 3) serial.push(dims.width, dims.height);
        }
        if (serial.some((value) => typeof Path2D !== "undefined" && value instanceof Path2D)) {
          recording.unsupported.push("Path2D");
        }
        const wireArgs = serial.map((value) =>
          typeof Path2D !== "undefined" && value instanceof Path2D ? {} : value,
        );
        const command = canvasCommand(name, wireArgs, saved);
        textRuns.append(
          recording.commands,
          command,
          command.op === "fillText" ? ctx.measureText(command.args[0]).width : undefined,
        );
        Reflect.apply(original, ctx, args);
      },
    });
  }
  recordings.set(canvas, recording);
  releases.set(canvas, () => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(ctx, name, descriptor);
      else Reflect.deleteProperty(ctx, name);
    }
    recording.commands.length = 0;
    recording.unsupported.length = 0;
    images.length = 0;
  });
  return recording;
}

/** Call after encodePage settles; releases closures/assets without waiting for GC. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  releases.get(canvas)?.();
  releases.delete(canvas);
  recordings.delete(canvas);
  binaryImages.delete(canvas);
  canvas.width = canvas.height = 0;
}

export type PageCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
  outputWidth?: number;
  outputHeight?: number;
};

function rectsDisjoint(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax + aw <= bx || bx + bw <= ax || ay + ah <= by || by + bh <= ay;
}

/**
 * 裁剪指定画布区域并丢弃完全位于区域外的裁剪组与基础绘制（如表格界面行号列标），
 * 避免不可见的幽灵文字残留进 PDF 文本层，再统一施加外层安全裁剪与留白平移。
 */
export function cropAndTranslateCommands(
  commands: readonly CanvasCommand[],
  marginPx: number,
  crop?: PageCrop,
): CanvasCommand[] {
  const dx = marginPx - (crop?.x ?? 0);
  const dy = marginPx - (crop?.y ?? 0);
  const translate = (cmd: CanvasCommand): CanvasCommand => {
    if (!cmd.state || (dx === 0 && dy === 0)) return cmd;
    const [a, b, c, d, e, f] = cmd.state.matrix;
    return {
      ...cmd,
      state: {
        ...cmd.state,
        matrix: [a, b, c, d, e + dx, f + dy],
      },
    };
  };

  if (!crop) {
    return dx === 0 && dy === 0 ? [...commands] : commands.map(translate);
  }

  // 第一遍：按 save/restore 栈深度过滤掉裁剪矩形与 crop 完全不相交的整组绘制（例如列标 A/B/C 与行号 1/2/3）。
  const filtered: CanvasCommand[] = [];
  let skipDepth = 0;
  let i = 0;
  while (i < commands.length) {
    const cmd = commands[i];
    if (skipDepth > 0) {
      if (cmd.op === "save") skipDepth += 1;
      else if (cmd.op === "restore") skipDepth -= 1;
      i += 1;
      continue;
    }

    if (cmd.op === "save") {
      // 检查紧随 save 的简单矩形裁剪：save -> (beginPath?) -> rect(rx,ry,rw,rh) -> clip
      let j = i + 1;
      if (commands[j]?.op === "beginPath") j += 1;
      const rectCmd = commands[j];
      const clipCmd = commands[j + 1];
      if (rectCmd?.op === "rect" && clipCmd?.op === "clip") {
        const [rx, ry, rw, rh] = rectCmd.args;
        if (rectsDisjoint(rx, ry, rw, rh, crop.x, crop.y, crop.width, crop.height)) {
          skipDepth = 1;
          i += 1;
          continue;
        }
      }
      filtered.push(translate(cmd));
      i += 1;
      continue;
    }

    if (cmd.op === "fillRect" || cmd.op === "strokeRect" || cmd.op === "clearRect") {
      const [rx, ry, rw, rh] = cmd.args;
      if (rectsDisjoint(rx, ry, rw, rh, crop.x, crop.y, crop.width, crop.height)) {
        i += 1;
        continue;
      }
    }

    // 过滤未包裹在 save 内的孤立路径描边（如表头左上角分割线，所有端点均落在 crop 左/上外部）。
    if (cmd.op === "beginPath") {
      let end = i + 1;
      let allOutsideTopLeft = true;
      let hasPoint = false;
      let skipped = false;
      while (end < commands.length) {
        const sub = commands[end];
        if (sub.op === "moveTo" || sub.op === "lineTo") {
          hasPoint = true;
          const [px, py] = sub.args;
          if (px > crop.x + 0.5 || py > crop.y + 0.5) allOutsideTopLeft = false;
          end += 1;
        } else if (sub.op === "stroke" || sub.op === "fill") {
          if (hasPoint && allOutsideTopLeft) {
            i = end + 1;
            skipped = true;
          }
          break;
        } else {
          break;
        }
      }
      if (skipped) continue;
    }

    filtered.push(translate(cmd));
    i += 1;
  }

  // 外层裁剪留 1px 容差，保证首行首列的细边框不会被半像素削掉。
  const baseState = commands.find((cmd) => cmd.state)?.state;
  if (!baseState) return filtered;
  const clipState: CanvasState = {
    ...baseState,
    matrix: [1, 0, 0, 1, 0, 0],
    alpha: 1,
    composite: "source-over",
  };
  return [
    { op: "save", args: [], state: clipState },
    { op: "beginPath", args: [], state: clipState },
    {
      op: "rect",
      args: [marginPx - 1, marginPx - 1, crop.width + 2, crop.height + 2],
      state: clipState,
    },
    { op: "clip", args: [], state: clipState },
    ...filtered,
    { op: "restore", args: [], state: clipState },
  ];
}

/** CCP1: magic、JSON 长度、JSON、图片数及各 PNG 长度/原始字节，整数使用 little-endian。 */
export async function encodePage(
  canvas: HTMLCanvasElement,
  widthPt: number,
  heightPt: number,
  fonts: readonly FontResource[] = [],
  marginPx = 0,
  crop?: PageCrop,
): Promise<Uint8Array> {
  const recording = recordings.get(canvas);
  if (!recording || !binaryImages.has(canvas)) throw new Error("Canvas was not recorded");
  if (!Number.isFinite(marginPx) || marginPx < 0) throw new Error("Invalid page margin");
  const commands = cropAndTranslateCommands(recording.commands, marginPx, crop);
  const outWidth = crop?.outputWidth ?? (crop ? crop.width : canvas.width) + marginPx * 2;
  const outHeight = crop?.outputHeight ?? (crop ? crop.height : canvas.height) + marginPx * 2;
  const json = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      size: { widthPt, heightPt },
      width: outWidth,
      height: outHeight,
      commands,
      unsupported: recording.unsupported,
      ...(fonts.length
        ? { fonts: fonts.map(({ family, weight, style }) => ({ family, weight, style })) }
        : {}),
    }),
  );
  const images = await Promise.all(binaryImages.get(canvas)!);
  const parts: BlobPart[] = [];
  const integer = (value: number) => {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return bytes;
  };
  parts.push(
    new TextEncoder().encode(fonts.length ? "CCP2" : "CCP1"),
    integer(json.length),
    json,
    integer(images.length),
  );
  for (const image of images) parts.push(integer(image.size), image);
  if (fonts.length) {
    if (
      fonts.length > 64 ||
      fonts.reduce((sum, font) => sum + font.bytes.byteLength, 0) > 64 * 1024 * 1024
    )
      throw new Error("Embedded fonts exceed document resource limits");
    parts.push(integer(fonts.length));
    for (const font of fonts)
      parts.push(integer(font.bytes.byteLength), new Uint8Array(font.bytes).buffer);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
