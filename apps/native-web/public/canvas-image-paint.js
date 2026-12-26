import {
  applyImageCropDisplay,
  clipShadowLayer,
  pictureSurface,
  paintCropChromeStyles,
  shadowFollowsClip,
} from "./canvas-element-paint.js";
import { imageA11y } from "./canvas-a11y.js";
import { t } from "./i18n.js";
/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */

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

  // The picture draws on its own layer, so a clip there never hides the handles on the box. A clipped picture's shadow comes from a layer that wraps that picture layer.
  const host = shadowFollowsClip(el) ? clipShadowLayer(node, el) : node;
  const surface = pictureSurface(host);
  surface.style.backgroundImage = `url("${mediaUrl(el.src)}")`;
  surface.style.backgroundRepeat = "no-repeat";
  const a11y = imageA11y(el);
  if (a11y.decorative) {
    surface.setAttribute("aria-hidden", "true");
    surface.removeAttribute("role");
    surface.removeAttribute("aria-label");
  } else {
    surface.removeAttribute("aria-hidden");
    surface.setAttribute("role", "img");
    surface.setAttribute("aria-label", a11y.label);
  }
  if (cropping) {
    node.classList.add("is-cropping");
    surface.style.clipPath = "";
    surface.style.backgroundSize = "100% 100%";
    surface.style.backgroundPosition = "0 0";
    for (const side of ["t", "b", "l", "r"]) {
      const dim = document.createElement("div");
      dim.className = `crop-dim crop-dim-${side}`;
      node.append(dim);
    }
    const frame = document.createElement("div");
    frame.className = "crop-frame";
    for (const [dir, left, top, label] of [
      ["nw", "0%", "0%", "左上裁切手柄"],
      ["n", "50%", "0%", "顶部裁切手柄"],
      ["ne", "100%", "0%", "右上裁切手柄"],
      ["e", "100%", "50%", "右侧裁切手柄"],
      ["se", "100%", "100%", "右下裁切手柄"],
      ["s", "50%", "100%", "底部裁切手柄"],
      ["sw", "0%", "100%", "左下裁切手柄"],
      ["w", "0%", "50%", "左侧裁切手柄"],
    ]) {
      const h = document.createElement("button");
      h.type = "button";
      h.className = `handle handle-crop handle-${dir}`;
      h.dataset.crop = dir;
      h.dataset.control = "element.image.crop.set";
      h.setAttribute("aria-label", t(label));
      h.style.left = left;
      h.style.top = top;
      h.addEventListener("pointerdown", (ev) => startCropDrag(ev, el, dir));
      h.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!ev.detail) {
          const side = dir.includes("w") ? "left" : dir.includes("e") ? "right" : dir === "n" ? "top" : "bottom";
          document.getElementById(`ctx-crop-${side}`)?.focus();
        }
      });
      h.addEventListener("keydown", (ev) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(ev.key)) return;
        ev.stopPropagation();
        if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229 || ev.altKey || ev.ctrlKey || ev.metaKey)
          return;
        ev.preventDefault();
        const step = ev.shiftKey ? 0.05 : 0.01;
        const dx = ev.key === "ArrowRight" ? step : ev.key === "ArrowLeft" ? -step : 0;
        const dy = ev.key === "ArrowDown" ? step : ev.key === "ArrowUp" ? -step : 0;
        nudgeCropHandle?.(el, dir, dx, dy);
      });
      frame.append(h);
    }
    node.append(frame);
    paintCropChromeStyles(node, crop);
  } else {
    applyImageCropDisplay(surface, el);
  }
}
