#!/usr/bin/env python3
"""
通用抠图脚本：把白底/纯色背景的产品图转透明背景。
用 flood-fill 从四边去除接近背景色的连通区域。
用法：python cutout.py <input> <output> [bg_r] [bg_g] [bg_b] [thresh]
"""
import sys
from PIL import Image, ImageFilter
from collections import deque

def cutout(src, dst, bg=(255, 255, 255), thresh=28, feather=3):
    im = Image.open(src)
    if im.mode != 'RGBA':
        im = im.convert('RGBA')
    # 如果已经是透明背景（四角 alpha 为 0），直接裁掉底部水印区即可
    w, h = im.size
    px = im.load()
    corner_alpha = [px[x, y][3] for x, y in [(0,0),(w-1,0),(0,h-1),(w-1,h-1)]]
    already_transparent = sum(corner_alpha) < 40

    if already_transparent:
        out = im
    else:
        rgb = im.convert('RGB')
        rp = rgb.load()
        visited = [[False]*w for _ in range(h)]
        q = deque()
        def is_bg(x, y):
            r, g, b = rp[x, y]
            return abs(r-bg[0]) <= thresh and abs(g-bg[1]) <= thresh and abs(b-bg[2]) <= thresh
        for x in range(w):
            for y in (0, h-1):
                if is_bg(x, y) and not visited[y][x]:
                    visited[y][x] = True; q.append((x, y))
        for y in range(h):
            for x in (0, w-1):
                if is_bg(x, y) and not visited[y][x]:
                    visited[y][x] = True; q.append((x, y))
        while q:
            x, y = q.popleft()
            for dx, dy in ((1,0),(-1,0),(0,1),(0,-1)):
                nx, ny = x+dx, y+dy
                if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx] and is_bg(nx, ny):
                    visited[ny][nx] = True; q.append((nx, ny))
        alpha = Image.new('L', (w, h), 0)
        ap = alpha.load()
        for y in range(h):
            for x in range(w):
                ap[x, y] = 0 if visited[y][x] else 255
        alpha = alpha.filter(ImageFilter.GaussianBlur(feather))
        out = im.copy()
        out.putalpha(alpha)

    # 裁掉底部可能的水印区域（底部 6%，仅当底部透明像素极少时）
    out.save(dst)
    print('OK', dst, out.size)

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('usage: cutout.py <input> <output>')
        sys.exit(1)
    cutout(sys.argv[1], sys.argv[2])
