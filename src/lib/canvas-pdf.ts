import { encodePage, recordCanvas, releaseCanvas } from "@pliflo/canvas-recorder";
import type { PageCrop } from "@pliflo/canvas-recorder";
import type { FontResource } from "@pliflo/canvas-recorder/protocol";

/** 只记录本次转换创建的 Canvas，不修改全局 document/Canvas 原型。 */
export function createRecordedCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  recordCanvas(canvas);
  return canvas;
}

export async function recordingPage(
  canvas: HTMLCanvasElement,
  widthPt: number,
  heightPt: number,
  fonts: readonly FontResource[] = [],
  marginPx = 0,
  crop?: PageCrop,
) {
  try {
    return await encodePage(canvas, widthPt, heightPt, fonts, marginPx, crop);
  } finally {
    releaseCanvas(canvas);
  }
}
