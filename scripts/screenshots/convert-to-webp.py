#!/usr/bin/env python3
"""將 PNG 截圖批次轉換為 WebP。

用法：
    python3 scripts/screenshots/convert-to-webp.py <來源目錄或檔案> [輸出目錄] [選項]

範例：
    # 原地轉換並刪除原 PNG
    python3 scripts/screenshots/convert-to-webp.py /tmp/capture --delete-source

    # 轉換整個目錄樹到目標目錄（保留子目錄結構）
    python3 scripts/screenshots/convert-to-webp.py docs/screenshots ../katan-assets/screenshots

需要 Pillow（且編譯時啟用 WebP 支援）。
"""

import argparse
import os
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

from PIL import Image, features


def convert_one(src: Path, dst: Path, quality: int, method: int, lossless: bool, delete_source: bool):
    dst.parent.mkdir(parents=True, exist_ok=True)
    src_size = src.stat().st_size
    with Image.open(src) as img:
        save_kwargs = {"format": "WEBP", "method": method}
        if lossless:
            save_kwargs["lossless"] = True
        else:
            save_kwargs["quality"] = quality
        img.save(dst, **save_kwargs)
    dst_size = dst.stat().st_size
    if delete_source and src.resolve() != dst.resolve():
        src.unlink()
    return src, dst, src_size, dst_size


def collect_pairs(source: Path, dest: Path | None) -> list[tuple[Path, Path]]:
    if source.is_file():
        if source.suffix.lower() != ".png":
            sys.exit(f"來源檔案不是 PNG：{source}")
        if dest is None:
            dst = source.with_suffix(".webp")
        elif dest.suffix.lower() == ".webp":
            dst = dest
        else:
            dst = dest / source.with_suffix(".webp").name
        return [(source, dst)]

    if not source.is_dir():
        sys.exit(f"找不到來源路徑：{source}")

    pairs: list[tuple[Path, Path]] = []
    for png in sorted(source.rglob("*.png")):
        if not png.is_file():
            continue
        rel = png.relative_to(source)
        target_root = dest if dest is not None else source
        dst = (target_root / rel).with_suffix(".webp")
        pairs.append((png, dst))
    return pairs


def main(argv: list[str]) -> int:
    if not features.check("webp"):
        sys.exit("Pillow 未啟用 WebP 支援，請安裝含 libwebp 的 Pillow。")

    parser = argparse.ArgumentParser(description="將 PNG 截圖批次轉換為 WebP。")
    parser.add_argument("source", type=Path, help="來源 PNG 檔案或目錄")
    parser.add_argument("dest", type=Path, nargs="?", default=None, help="輸出目錄（預設原地輸出）")
    parser.add_argument("--quality", type=int, default=85, help="有損壓縮品質 0-100（預設 85）")
    parser.add_argument("--method", type=int, default=6, help="WebP 壓縮等級 0-6（預設 6）")
    parser.add_argument("--lossless", action="store_true", help="使用無損 WebP 壓縮")
    parser.add_argument("--delete-source", action="store_true", help="轉換成功後刪除原 PNG")
    parser.add_argument(
        "--workers",
        type=int,
        default=min(8, os.cpu_count() or 4),
        help="平行工作程序數（預設最多 8）",
    )
    args = parser.parse_args(argv)

    pairs = collect_pairs(args.source, args.dest)
    if not pairs:
        print(f"在 {args.source} 找不到任何 PNG 檔案。")
        return 0

    total_src = 0
    total_dst = 0
    workers = max(1, min(args.workers, len(pairs)))

    if workers == 1:
        for src, dst in pairs:
            _, _, s, d = convert_one(src, dst, args.quality, args.method, args.lossless, args.delete_source)
            total_src += s
            total_dst += d
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            futures = [
                pool.submit(convert_one, src, dst, args.quality, args.method, args.lossless, args.delete_source)
                for src, dst in pairs
            ]
            for fut in as_completed(futures):
                _, _, s, d = fut.result()
                total_src += s
                total_dst += d

    saved_pct = (1 - total_dst / total_src) * 100 if total_src else 0.0
    print(
        f"converted {len(pairs)} PNG -> WebP: "
        f"{total_src / (1024 * 1024):.2f} MiB -> {total_dst / (1024 * 1024):.2f} MiB "
        f"(-{saved_pct:.1f}%)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
