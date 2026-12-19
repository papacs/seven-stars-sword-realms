"""Generate low/medium texture variants; high quality retains original sources.
Run: py -3.10 tools/optimize-assets.py (Python + Pillow/WebP).
Color uses WebP98; linear data rounds to 7 bits then lossless WebP, avoiding
chroma subsampling of normals. Originals and non-image model bytes are preserved.
"""
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import struct
import gzip
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
MANIFEST = PUBLIC / "assets/ph/manifest.json"
REPORT = ROOT / "tools/asset-optimization.json"
GROUND = {"sparse_grass", "leafy_grass", "dry_ground_rocks", "grass_path_3", "rock_boulder_dry", "forest_leaves_02", "rocky_terrain_02"}
MAPS = ("diffuse", "normal", "arm")
UNUSED_CHARACTER_ARM = {"rough_linen", "brown_leather"}


def digest(data):
    return sha256(data).hexdigest()


def resize(image):
    return image.resize((1024, 1024), Image.Resampling.LANCZOS) if max(image.size) > 1024 else image.copy()


def metrics(reference, decoded, normal=False):
    reference, decoded = reference.convert("RGBA"), decoded.convert("RGBA")
    hist = ImageChops.difference(reference, decoded).histogram()
    mse = sum(count * (value % 256) ** 2 for value, count in enumerate(hist)) / (reference.width * reference.height * 4)
    result = {"rmse": round(math.sqrt(mse), 5), "psnr": round(10 * math.log10(255 ** 2 / mse), 3) if mse else None}
    if normal:
        a, b = reference.load(), decoded.load()
        def vector(pixel):
            x, y = pixel[0] / 127.5 - 1, pixel[1] / 127.5 - 1
            z = pixel[2] / 127.5 - 1
            n = max(math.sqrt(x*x + y*y + z*z), 1e-9)
            return x/n, y/n, z/n
        angles = []
        for y in range(0, reference.height, max(1, reference.height // 64)):
            for x in range(0, reference.width, max(1, reference.width // 64)):
                u, v = vector(a[x, y]), vector(b[x, y])
                angles.append(math.degrees(math.acos(max(-1, min(1, sum(i*j for i, j in zip(u, v)))))))
        angles.sort()
        result["normalDegrees"] = {"mean": round(sum(angles) / len(angles), 4), "p95": round(angles[int((len(angles)-1)*.95)], 4), "max": round(angles[-1], 4)}
    return result


def encode(reference, color=False, normal=False):
    stream = BytesIO()
    if color:
        reference.save(stream, "WEBP", quality=98, alpha_quality=100, method=4, exact=True)
    else:
        quantized = reference.point([min(255, ((value + 1) // 2) * 2) for value in range(256)] * len(reference.getbands()))
        quantized.save(stream, "WEBP", lossless=True, method=2, exact=True)
    data = stream.getvalue()
    decoded = Image.open(BytesIO(data)).convert(reference.mode)
    if not color and decoded.tobytes() != quantized.tobytes():
        raise ValueError("Lossless data texture round-trip failed")
    return data, metrics(reference, decoded, normal)


def webp_extension(document, converted):
    if converted:
        for texture in document.get("textures", []):
            if texture.get("source") in converted:
                texture.setdefault("extensions", {})["EXT_texture_webp"] = {"source": texture.pop("source")}
        for key in ("extensionsUsed", "extensionsRequired"):
            document[key] = list(dict.fromkeys(document.get(key, []) + ["EXT_texture_webp"]))


def gzip_variants(models):
    records = []
    for path in [PUBLIC / model["output"] for model in models] + [PUBLIC / "assets/anims/mixamo.glb"]:
        original = path.read_bytes()
        compressed = gzip.compress(original, compresslevel=9, mtime=0)
        assert gzip.decompress(compressed) == original
        output = path.with_suffix(path.suffix + ".gz")
        output.write_bytes(compressed)
        records.append({"source": path.relative_to(PUBLIC).as_posix(), "output": output.relative_to(PUBLIC).as_posix(),
                        "sourceBytes": len(original), "bytes": len(compressed), "sha256": digest(compressed)})
    for model, record in zip(models, records):
        model["delivery"], model["deliveryBytes"] = record["output"], record["bytes"]
    return records


def generate():
    manifest = json.loads(MANIFEST.read_text("utf-8"))
    previous = json.loads(REPORT.read_text("utf-8")) if REPORT.exists() else {}
    original_manifest_bytes = previous.get("originalManifestBytes", MANIFEST.stat().st_size)
    records, model_records, image_cache = [], [], {}

    def texture(source, color=False, normal=False):
        key = (source, color, normal)
        if key in image_cache:
            return image_cache[key]
        path = PUBLIC / source
        raw = path.read_bytes()
        reference = resize(Image.open(path).convert("RGB"))
        data, quality = encode(reference, color, normal)
        output = path.with_name(f"{path.stem}-play1024-{digest(raw)[:10]}.webp")
        if len(data) < len(raw):
            output.write_bytes(data)
        else:
            output, data = path, raw
        result = output.relative_to(PUBLIC).as_posix()
        records.append({"source": [source], "output": result, "sourceBytes": len(raw), "bytes": len(data), "width": reference.width, "height": reference.height,
                        "sourceSha256": [digest(raw)], "sha256": digest(data), "quality": quality, "color": color, "normal": normal})
        image_cache[key] = result
        return result

    for name, entry in manifest["textures"].items():
        source = entry.get("source") or {key: entry[key] for key in ("res", *MAPS) if key in entry}
        entry["source"], entry["res"] = source, "1k"
        entry["diffuse"] = texture(source["diffuse"], color=True)
        entry.pop("packed", None)
        if name in GROUND and source.get("res") == "2k":
            # Canvas2D premultiplies alpha: never encode AO in data-map alpha.
            entry["normal"], entry["arm"] = source["normal"], source["arm"]
            for key in ("normal", "arm"):
                raw = (PUBLIC / source[key]).read_bytes()
                width, height = Image.open(BytesIO(raw)).size
                records.append({"source": [source[key]], "output": source[key], "sourceBytes": len(raw), "bytes": len(raw), "width": width, "height": height,
                                "sourceSha256": [digest(raw)], "sha256": digest(raw), "retainedOriginal": True, "color": False, "normal": key == "normal", "quality": {"rmse": 0, "psnr": None}})
        else:
            entry["normal"], entry["arm"] = texture(source["normal"], normal=True), texture(source["arm"])
        print(f"texture set: {name}", flush=True)

    for entry in manifest["models"].values():
        source = entry.get("source") or {"gltf": entry["gltf"]}
        entry["source"] = source
        path = PUBLIC / source["gltf"]
        document = json.loads(path.read_text("utf-8"))
        converted = set()
        for index, image in enumerate(document.get("images", [])):
            image_path = (path.parent / image["uri"]).relative_to(PUBLIC).as_posix()
            name = image["uri"].lower()
            chosen = texture(image_path, color="diff" in name, normal="nor_" in name)
            image["uri"] = (PUBLIC / chosen).relative_to(path.parent).as_posix()
            if chosen.endswith(".webp"):
                image["mimeType"] = "image/webp"
                converted.add(index)
        webp_extension(document, converted)
        output = path.with_name(f"{path.stem}-play.gltf")
        output.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")), "utf-8")
        entry["gltf"] = output.relative_to(PUBLIC).as_posix()
        print(f"model textures: {path.stem}", flush=True)

    for path in sorted((PUBLIC / "assets/models").glob("*.glb")):
        if path.stem.endswith("-play"):
            continue
        source = path.read_bytes()
        json_size = struct.unpack_from("<I", source, 12)[0]
        document = json.loads(source[20:20+json_size])
        binary = source[28+json_size:]
        original = deepcopy(document)
        color_indices, normal_indices = set(), set()
        for material in document.get("materials", []):
            for texture in (material.get("pbrMetallicRoughness", {}).get("baseColorTexture"), material.get("emissiveTexture")):
                if texture:
                    color_indices.add(document["textures"][texture["index"]]["source"])
            if material.get("normalTexture"):
                normal_indices.add(document["textures"][material["normalTexture"]["index"]]["source"])
        replacements, converted, image_records = {}, set(), []
        for index, image in enumerate(document.get("images", [])):
            view = document["bufferViews"][image["bufferView"]]
            raw = binary[view.get("byteOffset", 0):view.get("byteOffset", 0)+view["byteLength"]]
            reference = resize(Image.open(BytesIO(raw)).convert("RGBA" if index in color_indices else "RGB"))
            data, quality = encode(reference, index in color_indices, index in normal_indices)
            if len(data) < len(raw):
                replacements[image["bufferView"]] = data
                image["mimeType"] = "image/webp"
                converted.add(index)
            image_records.append({"image": index, "sourceBytes": len(raw), "bytes": min(len(data), len(raw)), "converted": index in converted, "width": reference.width, "height": reference.height, "quality": quality})
        webp_extension(document, converted)
        packed = bytearray()
        for index, view in enumerate(document["bufferViews"]):
            packed.extend(b"\0" * (-len(packed) % 4))
            raw = binary[view.get("byteOffset", 0):view.get("byteOffset", 0)+view["byteLength"]]
            data = replacements.get(index, raw)
            view["byteOffset"], view["byteLength"] = len(packed), len(data)
            packed.extend(data)
            if index not in replacements and bytes(packed[view["byteOffset"]:view["byteOffset"]+view["byteLength"]]) != raw:
                raise ValueError("Non-image binary data changed")
        document["buffers"][0]["byteLength"] = len(packed)
        encoded_json = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode()
        encoded_json += b" " * (-len(encoded_json) % 4)
        packed.extend(b"\0" * (-len(packed) % 4))
        data = struct.pack("<4sII", b"glTF", 2, 28+len(encoded_json)+len(packed)) + struct.pack("<I4s", len(encoded_json), b"JSON") + encoded_json + struct.pack("<I4s", len(packed), b"BIN\0") + packed
        output = path.with_name(f"{path.stem}-play.glb")
        output.write_bytes(data)
        assert document.get("animations") == original.get("animations") and document.get("skins") == original.get("skins")
        model_records.append({"source": path.relative_to(PUBLIC).as_posix(), "output": output.relative_to(PUBLIC).as_posix(), "sourceBytes": len(source), "bytes": len(data),
                              "sourceSha256": digest(source), "sha256": digest(data), "images": image_records})
        print(f"character: {path.name} {len(source)} -> {len(data)}", flush=True)

    compressed_records = gzip_variants(model_records)
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8")
    def reachable(optimized):
        paths = set()
        for name, entry in manifest["textures"].items():
            selected = entry if optimized else entry["source"]
            fields = ("diffuse", "normal") if optimized and name in UNUSED_CHARACTER_ARM else MAPS
            paths.update(selected[key] for key in fields if key in selected)
        for entry in manifest["models"].values():
            file = entry["gltf"] if optimized else entry["source"]["gltf"]
            paths.add(file)
            path = PUBLIC / file
            document = json.loads(path.read_text("utf-8"))
            for item in document.get("buffers", []) + document.get("images", []):
                if "uri" in item:
                    paths.add((path.parent / item["uri"]).relative_to(PUBLIC).as_posix())
        paths.update(record["delivery" if optimized else "source"] for record in model_records)
        paths.add("assets/anims/mixamo.glb.gz" if optimized else "assets/anims/mixamo.glb")
        return paths
    totals = {"before": sum((PUBLIC/path).stat().st_size for path in reachable(False)) + original_manifest_bytes,
              "after": sum((PUBLIC/path).stat().st_size for path in reachable(True)) + MANIFEST.stat().st_size}
    unused = [record for record in model_records if any(name in record["source"] for name in ("enemy-assassin", "enemy-shieldman"))]
    village = {key: total - sum(record["sourceBytes" if key == "before" else "deliveryBytes"] for record in unused) for key, total in totals.items()}
    report = {"originalManifestBytes": original_manifest_bytes, "preset": "low/med: 1024px delivery variants where smaller; original2k ground normal/ARM retained; high: original sources", "color": "WebP98", "data": "7bit channels + losslessWebP, or retained original",
              "disabledPacking": "RGBA AO packing disabled: Canvas2D alpha premultiplication changes data channels",
              "metricsDefinition": "RGBA RMSE/PSNR and 4096 regular-grid normal-angle samples against 1024px reference",
              "omittedUnusedArm": [manifest["textures"][name]["arm"] for name in sorted(UNUSED_CHARACTER_ARM)],
              "totalReferencedBytes": totals, "villageReferencedBytes": village, "records": records, "modelRecords": model_records, "gzipRecords": compressed_records}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(json.dumps({key: value for key, value in report.items() if key not in ("records", "modelRecords")}), flush=True)


if __name__ == "__main__":
    generate()
