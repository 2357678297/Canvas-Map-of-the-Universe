#!/usr/bin/env python3
"""
SAM3 mask post-processing validation helper.

This script deliberately keeps dependencies light: Pillow only. It can decode
COCO-style RLE, crop the original image by bbox, apply the mask as alpha, and
write full-canvas transparent PNG layers so SAM3 objects keep their original
position in previews, ZIP exports, and PSD exports.
"""

import argparse
import base64
import json
import os
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFilter


def _decode_compressed_counts(encoded):
    counts = []
    p = 0
    while p < len(encoded):
        x = 0
        k = 0
        more = True
        while more:
            if p >= len(encoded):
                raise ValueError("Invalid RLE counts: truncated compressed run")
            c = ord(encoded[p]) - 48
            if c < 0:
                raise ValueError("Invalid RLE counts: unexpected character")
            x |= (c & 0x1F) << (5 * k)
            more = (c & 0x20) != 0
            p += 1
            k += 1
            if (not more) and (c & 0x10):
                x |= -1 << (5 * k)
        if len(counts) > 2:
            x += counts[-2]
        counts.append(x)
    return counts


def _maybe_base64_decode(value):
    if not value or len(value) % 4 == 1:
        return None
    allowed = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=_-"
    if any(ch not in allowed for ch in value):
        return None
    try:
        normalized = value.replace("-", "+").replace("_", "/")
        return base64.b64decode(normalized).decode("latin1")
    except Exception:
        return None


def _score_counts(counts, total):
    if not counts:
        return float("inf")
    total_seen = 0
    penalty = 0
    for count in counts:
        if count < 0:
            penalty += total
        total_seen += count
    return abs(total - total_seen) + penalty


def _normalize_counts(raw_counts, total):
    if isinstance(raw_counts, list):
        return [int(v) for v in raw_counts]
    if not isinstance(raw_counts, str) or not raw_counts:
        raise ValueError("Invalid RLE counts: expected string or array")

    candidates = []
    try:
        candidates.append(_decode_compressed_counts(raw_counts))
    except Exception:
        pass

    decoded = _maybe_base64_decode(raw_counts)
    if decoded and decoded != raw_counts:
        try:
            candidates.append(_decode_compressed_counts(decoded))
        except Exception:
            pass

    if not candidates:
        raise ValueError("Invalid RLE counts: unable to decode compressed runs")
    candidates.sort(key=lambda counts: _score_counts(counts, total))
    return candidates[0]


def resolve_mask_size(mask_size, image_width, image_height):
    if not isinstance(mask_size, list) or len(mask_size) < 2:
        return image_width, image_height, "image"

    first = int(mask_size[0])
    second = int(mask_size[1])
    if first <= 0 or second <= 0:
        raise ValueError("Invalid RLE dimensions")

    # COCO convention is [height, width], but the current SAM3 upstream returns
    # [width, height]. Resolve against the actual resized image to avoid stripes.
    if first == image_height and second == image_width:
        return second, first, "height,width"
    if first == image_width and second == image_height:
        return first, second, "width,height"
    return second, first, "height,width"


def decode_coco_rle(mask, image_width, image_height):
    size = mask.get("size") or []
    width, height, order = resolve_mask_size(size, image_width, image_height)

    total = height * width
    counts = _normalize_counts(mask.get("counts"), total)
    flat_fortran = [0] * total
    pos = 0
    value = 0
    for count in counts:
        if count < 0:
            raise ValueError("Invalid RLE counts: negative run length")
        for _ in range(count):
            if pos >= total:
                break
            flat_fortran[pos] = value
            pos += 1
        value = 1 - value

    out = [0] * total
    idx = 0
    for x in range(width):
        for y in range(height):
            if idx < total:
                out[y * width + x] = flat_fortran[idx]
                idx += 1
    return out, width, height, order


def clamp_bbox(bbox, width, height):
    if not isinstance(bbox, list) or len(bbox) < 4:
        return 0, 0, width, height
    x1, y1, x2, y2 = [int(round(float(v))) for v in bbox[:4]]
    x1 = max(0, min(width - 1, x1))
    y1 = max(0, min(height - 1, y1))
    x2 = max(x1 + 1, min(width, x2))
    y2 = max(y1 + 1, min(height, y2))
    return x1, y1, x2, y2


def crop_mask(mask_flat, mask_width, mask_height, bbox):
    x1, y1, x2, y2 = bbox
    crop_width = x2 - x1
    crop_height = y2 - y1
    alpha = Image.new("L", (crop_width, crop_height), 0)
    pixels = alpha.load()
    for y in range(crop_height):
        src_y = y1 + y
        if src_y < 0 or src_y >= mask_height:
            continue
        for x in range(crop_width):
            src_x = x1 + x
            if 0 <= src_x < mask_width and mask_flat[src_y * mask_width + src_x]:
                pixels[x, y] = 255
    return alpha


def soften_alpha(alpha, radius):
    if radius <= 0:
        return alpha
    # Blur only the one-channel alpha image. This avoids raw RGBA stride issues.
    return alpha.filter(ImageFilter.GaussianBlur(radius=radius))


def safe_name(value, fallback):
    raw = str(value or fallback).strip().lower()
    chars = []
    for ch in raw:
        if ch.isalnum():
            chars.append(ch)
        elif ch in (" ", "-", "_"):
            chars.append("_")
    name = "".join(chars).strip("_")
    while "__" in name:
        name = name.replace("__", "_")
    return (name[:40] or fallback)


def process_manifest(manifest):
    image_path = manifest["image"]
    output_dir = manifest.get("output_dir") or tempfile.mkdtemp(prefix="sam3-postprocess-")
    feather = float(manifest.get("feather", 0.6))
    os.makedirs(output_dir, exist_ok=True)

    source = Image.open(image_path).convert("RGBA")
    image_width, image_height = source.size

    results = []
    for index, layer in enumerate(manifest.get("layers", []), start=1):
        label = layer.get("label") or "object_%d" % index
        bbox = clamp_bbox(layer.get("bbox"), image_width, image_height)
        x1, y1, x2, y2 = bbox
        crop = source.crop((x1, y1, x2, y2))

        mask = layer.get("mask")
        if mask:
            mask_flat, mask_width, mask_height, mask_order = decode_coco_rle(mask, image_width, image_height)
            alpha = crop_mask(mask_flat, mask_width, mask_height, bbox)
            alpha = soften_alpha(alpha, feather)
            crop.putalpha(alpha)
        else:
            mask_order = None

        # SAM3 returns object bboxes, but downstream layer preview/PSD expects
        # canvas-aligned layers. Keep the object at its original coordinates.
        canvas_layer = Image.new("RGBA", (image_width, image_height), (0, 0, 0, 0))
        canvas_layer.paste(crop, (x1, y1), crop)

        file_name = "layer_%02d_%s.png" % (index, safe_name(label, "object_%d" % index))
        output_path = os.path.join(output_dir, file_name)
        canvas_layer.save(output_path, "PNG")
        alpha_band = canvas_layer.getchannel("A")
        alpha_extrema = alpha_band.getextrema()
        results.append({
            "label": label,
            "source_index": layer.get("source_index"),
            "path": output_path,
            "width": canvas_layer.size[0],
            "height": canvas_layer.size[1],
            "alpha_min": alpha_extrema[0],
            "alpha_max": alpha_extrema[1],
            "bbox": [x1, y1, x2, y2],
            "mask_order": mask_order,
        })

    return {"ok": True, "output_dir": output_dir, "layers": results}


def make_uncompressed_rle(mask_flat, width, height):
    flat_fortran = []
    for x in range(width):
        for y in range(height):
            flat_fortran.append(1 if mask_flat[y * width + x] else 0)

    counts = []
    current = 0
    run = 0
    for value in flat_fortran:
        if value == current:
            run += 1
        else:
            counts.append(run)
            run = 1
            current = value
    counts.append(run)
    return {"size": [height, width], "counts": counts}


def self_test():
    output_dir = tempfile.mkdtemp(prefix="sam3-postprocess-selftest-")
    image_path = os.path.join(output_dir, "input.png")
    width, height = 180, 140

    image = Image.new("RGB", (width, height), (245, 245, 245))
    draw = ImageDraw.Draw(image)
    draw.rectangle((42, 24, 128, 108), fill=(80, 170, 230))
    draw.ellipse((54, 36, 116, 96), fill=(235, 120, 90))
    image.save(image_path, "PNG")

    mask_flat = [0] * (width * height)
    cx, cy, rx, ry = 85, 66, 44, 46
    for y in range(height):
        for x in range(width):
            if ((x - cx) * (x - cx)) / float(rx * rx) + ((y - cy) * (y - cy)) / float(ry * ry) <= 1:
                mask_flat[y * width + x] = 1

    manifest = {
        "image": image_path,
        "output_dir": output_dir,
        "feather": 0.6,
        "layers": [{
            "label": "synthetic object",
            "bbox": [38, 18, 132, 114],
            "mask": make_uncompressed_rle(mask_flat, width, height),
        }],
    }

    result = process_manifest(manifest)
    layer = result["layers"][0]
    with Image.open(layer["path"]) as output:
        if output.mode != "RGBA":
            raise AssertionError("Expected RGBA output")
        if output.size != (width, height):
            raise AssertionError("Unexpected canvas size: %s" % (output.size,))
        alpha = output.getchannel("A")
        alpha_min, alpha_max = alpha.getextrema()
        if alpha_min != 0 or alpha_max != 255:
            raise AssertionError("Unexpected alpha extrema: %s" % ((alpha_min, alpha_max),))
    result["self_test"] = True
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", help="Path to a JSON manifest. Reads stdin when omitted.")
    parser.add_argument("--self-test", action="store_true", help="Run synthetic mask validation.")
    args = parser.parse_args()

    try:
        if args.self_test:
            result = self_test()
        else:
            if args.manifest:
                with open(args.manifest, "r", encoding="utf-8") as f:
                    manifest = json.load(f)
            else:
                manifest = json.load(sys.stdin)
            result = process_manifest(manifest)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
