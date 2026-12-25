import { applyImageCropDisplay, clipShadowLayer, pictureSurface, shadowFollowsClip } from "./canvas-element-paint.js";
import { t } from "./i18n.js";
/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */

/** @param {string} dir */
function cropHandleLabel(dir) {
  /** @type {Record<string, string>} */
  const names = {
    nw: t("左上裁切手柄"),
    n: t("顶部裁切手柄"),
    ne: t("右上裁切手柄"),
    e: t("右侧裁切手柄"),
    se: t("右下裁切手柄"),
    s: t("底部裁切手柄"),
    sw: t("左下裁切手柄"),
    w: t("左侧裁切手柄"),
  };
  return names[dir] || t("裁切手柄");
}

/**
 *  The picture of an image element, painted onto its `.el` box. The render model's clip and crop set the picture layer; while the crop tool is open the full picture and the crop chrome show instead.
 * @param {HTMLElement} node
 * @param {RenderElement} el
 * @param {{
 *  cropping: boolean;
 *  mediaUrl: (src: string | undefined) => string;
 *  startCropDrag: (ev: PointerEvent, el: RenderElement, dir: string) => void;
 *  nudgeCropHandle?: (el: RenderElement, dir: string, dx: number, dy: number) => void;
 * }} context
 */
export function paintCanvasImage(node, el, { cropping, mediaUrl, startCropDrag, nudgeCropHandle }) {
  const crop = el.crop || {};
  const l = crop.left || 0;
  const t = crop.top || 0;
  const r = crop.right || 0;
  const b = crop.bottom || 0;
  // The picture draws on its own layer, so a clip there never hides the handles on the box. A clipped picture's shadow comes from a layer that wraps that picture layer.
  const host = shadowFollowsClip(el) ? clipShadowLayer(node, el) : node;
  const surface = pictureSurface(host);
  surface.style.backgroundImage = `url("${mediaUrl(el.src)}")`;
  surface.style.backgroundRepeat = "no-repeat";
  if (cropping) {
    node.classList.add("is-cropping");
    surface.style.clipPath = "";
    surface.style.backgroundSize = "100% 100%";
    surface.style.backgroundPosition = "0 0";
    /** @param {string} cls @param {Partial<CSSStyleDeclaration>} style */
    const dim = (cls, style) => {
      const d = document.createElement("div");
      d.className = `crop-dim ${cls}`;
      Object.assign(d.style, style);
      node.append(d);
    };
    dim("crop-dim-t", { left: "0", top: "0", right: "0", height: `${t * 100}%` });
    dim("crop-dim-b", { left: "0", bottom: "0", right: "0", height: `${b * 100}%` });
    dim("crop-dim-l", {
      left: "0",
      top: `${t * 100}%`,
      width: `${l * 100}%`,
      bottom: `${b * 100}%`,
    });
    dim("crop-dim-r", {
      right: "0",
      top: `${t * 100}%`,
      width: `${r * 100}%`,
      bottom: `${b * 100}%`,
    });
    const frame = document.createElement("div");
    frame.className = "crop-frame";
    frame.style.left = `${l * 100}%`;
    frame.style.top = `${t * 100}%`;
    frame.style.right = `${r * 100}%`;
    frame.style.bottom = `${b * 100}%`;
    for (const [dir, left, top] of /** @type {[string, string, string][]} */ ([
      ["nw", "0%", "0%"],
      ["n", "50%", "0%"],
      ["ne", "100%", "0%"],
      ["e", "100%", "50%"],
      ["se", "100%", "100%"],
      ["s", "50%", "100%"],
      ["sw", "0%", "100%"],
      ["w", "0%", "50%"],
    ])) {
      const h = document.createElement("button");
      h.type = "button";
      h.className = `handle handle-crop handle-${dir}`;
      h.dataset.crop = dir;
      h.setAttribute("aria-label", cropHandleLabel(dir));
      h.style.left = left;
      h.style.top = top;
      h.addEventListener("pointerdown", (ev) => startCropDrag(ev, el, dir));
      h.addEventListener("keydown", (ev) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(ev.key)) return;
        ev.preventDefault();
        ev.stopPropagation();
        const step = ev.shiftKey ? 0.05 : 0.01;
        const dx = ev.key === "ArrowRight" ? step : ev.key === "ArrowLeft" ? -step : 0;
        const dy = ev.key === "ArrowDown" ? step : ev.key === "ArrowUp" ? -step : 0;
        nudgeCropHandle?.(el, dir, dx, dy);
      });
      frame.append(h);
    }
    node.append(frame);
  } else {
    applyImageCropDisplay(surface, el);
  }
}
